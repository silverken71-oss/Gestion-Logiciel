/**
 * E-mail (§6) : réglages (désactivé par défaut), mot de passe SMTP chiffré (AEAD, secret
 * `smtp_password`), file persistante `email_outbox`, envoi avec backoff, récapitulatif quotidien.
 * Aucun paquet SMTP n'est émis tant que l'envoi n'est pas activé (EF-73).
 */
import type { EmailKind, SmtpSecurity } from '@gestion-stock/shared';
import { isoWeekday, localDate } from '@gestion-stock/shared/domain/alert-rules';
import type {
  EmailTestResult,
  EmailSettings,
  PutEmailSettingsInput,
} from '@gestion-stock/shared/schemas/email';
import { SETTINGS_DEFINITIONS, type SettingKey } from '@gestion-stock/shared/schemas/settings';
import type { z } from 'zod';
import { deleteSecret, getSecret, putSecret } from '../../crypto/aead.js';
import type { Keystore } from '../../crypto/keystore.js';
import type { Tx, WithTx } from '../../db/tx.js';
import type { Actor, Clock } from '../../types.js';
import type { AuditService } from '../audit/service.js';
import { readSetting } from '../alerts/snapshot.js';
import { buildDigest, oneLine, type DigestAlert } from './digest.js';
import {
  nodemailerSender,
  sanitizeSmtpError,
  type MailMessage,
  type MailSender,
  type SmtpConfig,
} from './transport.js';

export type EmailSettingsView = z.output<typeof EmailSettings>;
export type EmailSettingsInput = z.output<typeof PutEmailSettingsInput>;
export type EmailTestOutcome = z.output<typeof EmailTestResult>;

export interface EnqueueInput {
  kind: EmailKind;
  runKey: string;
  recipients: readonly string[];
  subject: string;
  text: string;
  html: string;
  alertIds?: readonly number[];
}

export interface OutboxStats {
  sent: number;
  failed: number;
  abandoned: number;
}

export type DigestOutcome = 'DISABLED' | 'IGNORE' | 'QUEUED';

export interface EmailService {
  getSettings(tx: Tx): EmailSettingsView;
  putSettings(
    tx: Tx,
    actor: Actor,
    input: EmailSettingsInput,
    ip?: string | null,
  ): EmailSettingsView;
  sendTest(actor: Actor, to?: string): Promise<EmailTestOutcome>;
  /** Met un message en file (la file ne vérifie pas l'activation : l'appelant le fait). */
  enqueue(tx: Tx, input: EnqueueInput): number;
  /** Envoi de la file : messages dus, backoff, abandon à 7 jours. Jamais bloquant. */
  processOutbox(): Promise<OutboxStats>;
  /** Récapitulatif du jour : met en file s'il y a du nouveau (§5.4) ; sinon IGNORE. */
  queueDigest(): DigestOutcome;
  isEnabled(tx: Tx): boolean;
}

export interface EmailServiceDeps {
  withTx: WithTx;
  read: Tx;
  keystore: Keystore;
  clock: Clock;
  audit: AuditService;
  sender?: MailSender;
  /** URL du logiciel sur le réseau local, citée dans le récapitulatif. */
  baseUrl?: string | null;
}

const MS = { min: 60_000, hour: 3_600_000, day: 86_400_000 };
const ABANDON_AFTER_MS = 7 * MS.day;

/** Délai avant la tentative suivante : 15 min, 30 min, 1 h, puis toutes les heures. */
export function backoffMs(attempts: number): number {
  if (attempts <= 1) return 15 * MS.min;
  if (attempts === 2) return 30 * MS.min;
  return MS.hour;
}

interface EmailConfig {
  enabled: boolean;
  host: string;
  port: number;
  security: SmtpSecurity;
  username: string;
  from: string;
  recipients: string[];
  sendTime: string;
}

interface OutboxRow {
  id: number;
  kind: EmailKind;
  recipients_json: string;
  subject: string;
  body_text: string;
  body_html: string;
  alert_ids_json: string;
  attempts: number;
  created_at: string;
}

export function createEmailService(deps: EmailServiceDeps): EmailService {
  const { withTx, read, keystore, clock, audit } = deps;
  const sender = deps.sender ?? nodemailerSender;
  let processing: Promise<OutboxStats> | null = null;

  function loadConfig(tx: Tx): EmailConfig {
    return {
      enabled: readSetting(tx, 'email.enabled'),
      host: readSetting(tx, 'email.host'),
      port: readSetting(tx, 'email.port'),
      security: readSetting(tx, 'email.security'),
      username: readSetting(tx, 'email.username'),
      from: readSetting(tx, 'email.from'),
      recipients: [...readSetting(tx, 'email.recipients')],
      sendTime: readSetting(tx, 'email.sendTime'),
    };
  }

  function loadPassword(tx: Tx): string | null {
    return getSecret(tx, keystore, 'smtp_password')?.toString('utf8') ?? null;
  }

  function smtpConfig(tx: Tx, cfg: EmailConfig): SmtpConfig {
    return {
      host: cfg.host,
      port: cfg.port,
      security: cfg.security,
      username: cfg.username,
      password: cfg.username ? loadPassword(tx) : null,
    };
  }

  function isEnabled(tx: Tx): boolean {
    const c = loadConfig(tx);
    return c.enabled && c.host !== '' && c.from !== '' && c.recipients.length > 0;
  }

  function getSettings(tx: Tx): EmailSettingsView {
    const c = loadConfig(tx);
    const lastSent = tx.get<{ id: number; sent_at: string }>(
      `SELECT id, sent_at FROM email_outbox WHERE status = 'ENVOYE' ORDER BY id DESC LIMIT 1`,
    );
    const lastErr = tx.get<{ id: number; last_error: string }>(
      `SELECT id, last_error FROM email_outbox WHERE last_error IS NOT NULL ORDER BY id DESC LIMIT 1`,
    );
    return {
      enabled: c.enabled,
      host: c.host,
      port: c.port,
      security: c.security,
      username: c.username,
      hasPassword:
        tx.get<{ n: number }>(`SELECT COUNT(*) AS n FROM secrets WHERE name = 'smtp_password'`)
          ?.n === 1,
      from: c.from,
      recipients: c.recipients,
      sendTime: c.sendTime,
      lastSentAt: lastSent?.sent_at ?? null,
      lastError: lastErr && (!lastSent || lastErr.id > lastSent.id) ? lastErr.last_error : null,
    };
  }

  function putSettings(
    tx: Tx,
    actor: Actor,
    input: EmailSettingsInput,
    ip: string | null = null,
  ): EmailSettingsView {
    const now = clock.now();
    const before = loadConfig(tx);
    const next: Record<string, unknown> = {
      'email.enabled': input.enabled,
      'email.host': input.host,
      'email.port': input.port,
      'email.security': input.security,
      'email.username': input.username ?? before.username,
      'email.from': input.from,
      'email.recipients': input.recipients,
      'email.sendTime': input.sendTime,
    };
    const prev: Record<string, unknown> = {
      'email.enabled': before.enabled,
      'email.host': before.host,
      'email.port': before.port,
      'email.security': before.security,
      'email.username': before.username,
      'email.from': before.from,
      'email.recipients': before.recipients,
      'email.sendTime': before.sendTime,
    };
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    for (const [key, value] of Object.entries(next)) {
      if (JSON.stringify(value) === JSON.stringify(prev[key])) continue;
      SETTINGS_DEFINITIONS[key as SettingKey].parse(value);
      tx.run(
        `INSERT INTO settings (key, value_json, updated_at, updated_by) VALUES (?, ?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json,
           updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
        [key, JSON.stringify(value), now.toISOString(), actor.userId],
      );
      changes[key.replace('email.', '')] = { before: prev[key], after: value };
    }
    let passwordChanged = false;
    if (typeof input.password === 'string' && input.password !== '') {
      putSecret(tx, keystore, 'smtp_password', input.password, now);
      passwordChanged = true;
    } else if (input.password === null) {
      deleteSecret(tx, 'smtp_password');
      passwordChanged = true;
    }
    audit.record(tx, actor, {
      action: 'EMAIL_SETTINGS_UPDATED',
      entityType: 'settings',
      entityId: 'email',
      ip,
      data: { changes, smtpPasswordChanged: passwordChanged },
    });
    return getSettings(tx);
  }

  async function sendTest(actor: Actor, to?: string): Promise<EmailTestOutcome> {
    const { cfg, smtp, cabinet } = withTx((tx) => ({
      cfg: loadConfig(tx),
      smtp: smtpConfig(tx, loadConfig(tx)),
      cabinet: readSetting(tx, 'cabinetName'),
    }));
    const recipient = to ?? cfg.recipients[0];
    if (!cfg.host || !cfg.from || !recipient) {
      return {
        ok: false,
        message: 'Renseignez d’abord le serveur SMTP, l’expéditeur et un destinataire.',
      };
    }
    const message: MailMessage = {
      from: cfg.from,
      to: [recipient],
      subject: oneLine(`[${cabinet}] Test d'envoi`).slice(0, 200),
      text: 'Ceci est un e-mail de test de la gestion des stocks. Aucune action n’est requise.',
      html: '<p>Ceci est un e-mail de test de la gestion des stocks. Aucune action n’est requise.</p>',
    };
    try {
      await sender(smtp, message);
      withTx((tx) =>
        audit.record(tx, actor, {
          action: 'EMAIL_SENT',
          entityType: 'email',
          data: { test: true },
        }),
      );
      return { ok: true, message: `E-mail de test envoyé à ${recipient}.` };
    } catch (err) {
      const msg = sanitizeSmtpError(err, [smtp.password, smtp.username]);
      withTx((tx) =>
        audit.record(tx, actor, {
          action: 'EMAIL_FAILED',
          entityType: 'email',
          data: { test: true, error: msg },
        }),
      );
      return { ok: false, message: msg };
    }
  }

  function enqueue(tx: Tx, input: EnqueueInput): number {
    const now = clock.now().toISOString();
    if (input.kind === 'DIGEST' || input.kind === 'REMINDER') {
      // Un récapitulatif plus récent couvre les mêmes changements : pas de rafale au retour du réseau.
      tx.run(
        `UPDATE email_outbox SET status = 'REMPLACE'
          WHERE status = 'EN_ATTENTE' AND kind IN ('DIGEST','REMINDER')`,
      );
    }
    return tx.run(
      `INSERT INTO email_outbox (kind, run_key, recipients_json, subject, body_text, body_html,
                                 alert_ids_json, status, attempts, next_attempt_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'EN_ATTENTE', 0, ?, ?)`,
      [
        input.kind,
        input.runKey,
        JSON.stringify(input.recipients),
        oneLine(input.subject).slice(0, 200),
        input.text,
        input.html,
        JSON.stringify(input.alertIds ?? []),
        now,
        now,
      ],
    ).lastInsertRowid;
  }

  function queueDigest(): DigestOutcome {
    return withTx((tx): DigestOutcome => {
      if (!isEnabled(tx)) return 'DISABLED';
      const cfg = loadConfig(tx);
      const now = clock.now();
      const tz = readSetting(tx, 'timezone');
      const today = localDate(now, tz);
      const lastSent = tx.get<{ c: string | null }>(
        `SELECT MAX(created_at) AS c FROM email_outbox
          WHERE status = 'ENVOYE' AND kind IN ('DIGEST','REMINDER')`,
      )?.c;
      /** `since` : alertes créées ou aggravées après cet instant ; `criticalOnly` : rappel. */
      const select = (since: string | null, criticalOnly: boolean): DigestAlert[] =>
        tx
          .all<{
            id: number;
            type: DigestAlert['type'];
            severity: DigestAlert['severity'];
            tier_days: number | null;
            details_json: string;
          }>(
            `SELECT id, type, severity, tier_days, details_json FROM alerts
              WHERE status = 'ACTIVE'
                AND (?1 IS NULL OR last_changed_at > ?1)
                AND (?2 = 0 OR severity = 'critical')
              ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, id`,
            [since, criticalOnly ? 1 : 0],
          )
          .map((r) => ({
            id: r.id,
            type: r.type,
            severity: r.severity,
            tierDays: r.tier_days,
            details: JSON.parse(r.details_json) as Record<string, unknown>,
          }));

      let kind: EmailKind = 'DIGEST';
      let alerts = select(lastSent ?? null, false);
      if (alerts.length === 0 && isoWeekday(today) === 1) {
        alerts = select(null, true);
        kind = 'REMINDER';
      }
      if (alerts.length === 0) return 'IGNORE';

      const content = buildDigest({
        cabinetName: readSetting(tx, 'cabinetName'),
        alerts,
        baseUrl: deps.baseUrl ?? null,
        lastAuditHmac: audit.lastHmac(tx),
        reminder: kind === 'REMINDER',
      });
      enqueue(tx, {
        kind,
        runKey: today,
        recipients: cfg.recipients,
        subject: content.subject,
        text: content.text,
        html: content.html,
        alertIds: content.alertIds,
      });
      return 'QUEUED';
    });
  }

  async function runOutbox(): Promise<OutboxStats> {
    const stats: OutboxStats = { sent: 0, failed: 0, abandoned: 0 };
    const now = clock.now();

    // Envoi désactivé : AUCUN paquet SMTP ; les messages en attente sont abandonnés.
    const gate = withTx((tx) => {
      const cfg = loadConfig(tx);
      if (!cfg.enabled) {
        stats.abandoned += tx.run(
          `UPDATE email_outbox SET status = 'ABANDONNE', last_error = 'Envoi désactivé'
            WHERE status = 'EN_ATTENTE'`,
        ).changes;
        return null;
      }
      if (!cfg.host || !cfg.from) return null;
      return { cfg, smtp: smtpConfig(tx, cfg) };
    });
    if (!gate) return stats;

    const due = read.all<OutboxRow>(
      `SELECT id, kind, recipients_json, subject, body_text, body_html, alert_ids_json, attempts, created_at
         FROM email_outbox WHERE status = 'EN_ATTENTE' AND next_attempt_at <= ? ORDER BY id`,
      [now.toISOString()],
    );
    for (const row of due) {
      const recipients = JSON.parse(row.recipients_json) as string[];
      try {
        await sender(gate.smtp, {
          from: gate.cfg.from,
          to: recipients,
          subject: row.subject,
          text: row.body_text,
          html: row.body_html,
        });
      } catch (err) {
        const message = sanitizeSmtpError(err, [gate.smtp.password, gate.smtp.username]);
        const attempts = row.attempts + 1;
        const abandon = now.getTime() - new Date(row.created_at).getTime() >= ABANDON_AFTER_MS;
        withTx((tx) => {
          tx.run(
            `UPDATE email_outbox SET attempts = ?, last_error = ?, status = ?, next_attempt_at = ?
              WHERE id = ?`,
            [
              attempts,
              message,
              abandon ? 'ABANDONNE' : 'EN_ATTENTE',
              new Date(now.getTime() + backoffMs(attempts)).toISOString(),
              row.id,
            ],
          );
          const recent = tx.get<{ id: number }>(
            `SELECT id FROM audit_log WHERE action = 'EMAIL_FAILED' AND ts > ? LIMIT 1`,
            [new Date(now.getTime() - MS.day).toISOString()],
          );
          if (!recent || abandon) {
            audit.record(tx, null, {
              action: 'EMAIL_FAILED',
              entityType: 'email_outbox',
              entityId: row.id,
              data: { attempts, error: message, abandoned: abandon },
            });
          }
        });
        stats.failed++;
        if (abandon) stats.abandoned++;
        // Réseau ou serveur SMTP indisponible : inutile d'insister sur les suivants ce tour-ci.
        break;
      }
      withTx((tx) => {
        const ts = clock.now().toISOString();
        tx.run(
          `UPDATE email_outbox SET status = 'ENVOYE', attempts = ?, sent_at = ?, last_error = NULL WHERE id = ?`,
          [row.attempts + 1, ts, row.id],
        );
        for (const alertId of JSON.parse(row.alert_ids_json) as number[]) {
          tx.run('UPDATE alerts SET last_notified_at = ? WHERE id = ?', [ts, alertId]);
        }
        audit.record(tx, null, {
          action: 'EMAIL_SENT',
          entityType: 'email_outbox',
          entityId: row.id,
          data: { kind: row.kind, recipientCount: recipients.length },
        });
      });
      stats.sent++;
    }
    return stats;
  }

  function processOutbox(): Promise<OutboxStats> {
    processing ??= runOutbox().finally(() => {
      processing = null;
    });
    return processing;
  }

  return { getSettings, putSettings, sendTest, enqueue, processOutbox, queueDigest, isEnabled };
}
