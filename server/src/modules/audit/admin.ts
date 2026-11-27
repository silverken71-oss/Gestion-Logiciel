/**
 * Consultation et maintenance du journal d'audit (§5.11) : lecture paginée filtrée, vérification
 * de la chaîne HMAC, purge de rétention encadrée.
 *
 * Purge : uniquement un PRÉFIXE de la chaîne plus ancien que la rétention (≥ 1 an, défaut 3 ans),
 * jamais la dernière entrée, refusée si la chaîne est rompue (elle effacerait la preuve), précédée
 * d'une sauvegarde chiffrée si les clés existent. Dans une seule transaction : `cutoff` posé dans
 * `_audit_purge` (seul moyen de lever le trigger), suppression, remise à vide, puis entrée
 * `AUDIT_PURGED {upToId, lastPurgedHmac}` servant d'ancre à la vérification.
 */
import type { AppDeps } from '../../app.js';
import { AppError } from '../../errors.js';
import type { Actor } from '../../types.js';
import { readSetting } from '../backup/keys.js';
import { loadBackupKeys } from '../backup/keys.js';
import { backupServiceFor } from '../backup/service.js';
import { nextDay, startOfLocalDayUtc } from '../system/local-time.js';

export const MIN_RETENTION_YEARS = 1;
export const DEFAULT_RETENTION_YEARS = 3;

export interface AuditListFilters {
  userId?: number | undefined;
  action?: string | undefined;
  entityType?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  page: number;
  pageSize: number;
}

interface Row {
  id: number;
  ts: string;
  user_id: number | null;
  display_name: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  ip: string | null;
  data_json: string;
  hmac: string;
}

const WHERE = `(:userId IS NULL OR a.user_id = :userId)
   AND (:action IS NULL OR a.action = :action)
   AND (:entityType IS NULL OR a.entity_type = :entityType)
   AND (:fromTs IS NULL OR a.ts >= :fromTs)
   AND (:toTs IS NULL OR a.ts < :toTs)`;

const LIST_SQL = `SELECT a.id, a.ts, a.user_id, u.display_name, a.action, a.entity_type, a.entity_id,
       a.ip, a.data_json, a.hmac
  FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
 WHERE ${WHERE}
 ORDER BY a.id DESC LIMIT :limit OFFSET :offset`;
const COUNT_SQL = `SELECT count(*) AS n FROM audit_log a WHERE ${WHERE}`;

function timezone(deps: AppDeps): string {
  const tz = readSetting(deps.read, 'timezone');
  return typeof tz === 'string' ? tz : 'Europe/Paris';
}

function parseData(json: string): Record<string, unknown> {
  try {
    const v = JSON.parse(json) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function listAudit(deps: AppDeps, f: AuditListFilters) {
  const tz = timezone(deps);
  // Bornes en jours locaux du cabinet, `to` inclus.
  const filters = {
    userId: f.userId ?? null,
    action: f.action ?? null,
    entityType: f.entityType ?? null,
    fromTs: f.from ? startOfLocalDayUtc(f.from, tz).toISOString() : null,
    toTs: f.to ? startOfLocalDayUtc(nextDay(f.to), tz).toISOString() : null,
  };
  const total = deps.read.get<{ n: number }>(COUNT_SQL, filters)?.n ?? 0;
  const rows = deps.read.all<Row>(LIST_SQL, {
    ...filters,
    limit: f.pageSize,
    offset: (f.page - 1) * f.pageSize,
  });
  return {
    items: rows.map((r) => ({
      id: r.id,
      ts: r.ts,
      userId: r.user_id,
      userDisplayName: r.display_name,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      ip: r.ip,
      data: parseData(r.data_json),
      hmac: r.hmac,
    })),
    total,
    page: f.page,
    pageSize: f.pageSize,
  };
}

/** Vérifie la chaîne et consigne le résultat (`AUDIT_VERIFIED`). */
export function verifyAudit(deps: AppDeps, actor: Actor | null, ip: string | null) {
  const result = deps.audit.verify(deps.db);
  deps.withTx((tx) =>
    deps.audit.record(tx, actor, {
      action: 'AUDIT_VERIFIED',
      ip,
      data: {
        ok: result.ok,
        checked: result.checked,
        ...(result.firstBrokenId !== undefined ? { firstBrokenId: result.firstBrokenId } : {}),
      },
    }),
  );
  return result;
}

export function retentionCutoff(now: Date, years: number): Date {
  const cutoff = new Date(now.getTime());
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - years);
  return cutoff;
}

export function purgeAudit(
  deps: AppDeps,
  actor: Actor,
  ip: string,
): { purged: number; upToId: number | null } {
  const setting = readSetting(deps.read, 'auditRetentionYears');
  const years = Math.max(
    MIN_RETENTION_YEARS,
    typeof setting === 'number' && Number.isInteger(setting) ? setting : DEFAULT_RETENTION_YEARS,
  );
  const cutoff = retentionCutoff(deps.clock.now(), years).toISOString();

  const verification = deps.audit.verify(deps.db);
  if (!verification.ok) {
    throw AppError.of(
      'CONFLICT',
      { reason: 'AUDIT_CHAIN_BROKEN' },
      {
        message: 'Purge refusée : la chaîne d’audit est rompue (vérifiez le journal).',
      },
    );
  }

  const bounds = (): { upper: number; count: number } => {
    const max = deps.read.get<{ m: number | null }>('SELECT MAX(id) AS m FROM audit_log')?.m ?? 0;
    const firstYoung = deps.read.get<{ m: number | null }>(
      'SELECT MIN(id) AS m FROM audit_log WHERE ts >= ?',
      [cutoff],
    )?.m;
    // Préfixe uniquement, et jamais la dernière entrée (elle porte la suite de la chaîne).
    const upper = Math.min((firstYoung ?? max + 1) - 1, max - 1);
    const count =
      upper > 0
        ? (deps.read.get<{ n: number }>('SELECT count(*) AS n FROM audit_log WHERE id <= ?', [
            upper,
          ])?.n ?? 0)
        : 0;
    return { upper, count };
  };
  if (bounds().count === 0) return { purged: 0, upToId: null };

  // Archive chiffrée avant suppression (si l'installation est terminée).
  if (loadBackupKeys(deps.read, deps.keystore)) {
    backupServiceFor(deps).create({ actor, ip, suffix: 'purge', reason: 'pre-purge' });
  }

  return deps.withTx((tx) => {
    const { upper, count } = bounds();
    if (count === 0) return { purged: 0, upToId: null };
    const last = tx.get<{ id: number; hmac: string }>(
      'SELECT id, hmac FROM audit_log WHERE id <= ? ORDER BY id DESC LIMIT 1',
      [upper],
    )!;
    tx.run('INSERT INTO _audit_purge (cutoff) VALUES (?)', [cutoff]);
    const deleted = tx.run('DELETE FROM audit_log WHERE id <= ?', [last.id]).changes;
    tx.run('DELETE FROM _audit_purge');
    deps.audit.record(tx, actor, {
      action: 'AUDIT_PURGED',
      ip,
      data: {
        upToId: last.id,
        lastPurgedHmac: last.hmac,
        purged: deleted,
        cutoff,
        retentionYears: years,
      },
    });
    return { purged: deleted, upToId: last.id };
  });
}
