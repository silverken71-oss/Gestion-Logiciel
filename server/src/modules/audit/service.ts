/**
 * Journal d'audit immuable chaîné par HMAC (§5.11).
 *
 * `audit.record(tx, actor, event)` s'appelle DANS la transaction de l'action (pas d'action sans
 * trace, pas de trace sans action). Sous `BEGIN IMMEDIATE`, les écritures sont sérialisées : la
 * lecture du dernier HMAC puis l'insertion ne peuvent pas s'entrelacer.
 *
 *   hmac = HMAC-SHA256(clé « audit-hmac », prev_hmac || canonicalJSON({id, ts, user_id, action,
 *          entity_type, entity_id, ip, data_json}))
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AuditAction } from '@gestion-stock/shared';
import type { DbConnection } from '../../db/connection.js';
import type { Tx } from '../../db/tx.js';
import type { Keystore } from '../../crypto/keystore.js';
import type { Actor, Clock } from '../../types.js';
import { canonicalJson } from './canonical-json.js';

export const GENESIS_HMAC = '0'.repeat(64);
export const AUDIT_DATA_MAX = 16384;

export interface AuditEvent {
  action: AuditAction;
  entityType?: string;
  entityId?: string | number;
  /** Avant/après des champs modifiés ; jamais de mot de passe, jeton, code ni valeur de secret. */
  data?: Record<string, unknown>;
  ip?: string | null;
}

export interface AuditRow {
  id: number;
  ts: string;
  user_id: number | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  ip: string | null;
  data_json: string;
  prev_hmac: string;
  hmac: string;
}

export interface AuditVerification {
  ok: boolean;
  checked: number;
  firstBrokenId?: number;
  lastHmac?: string;
}

/** Clés dont la valeur est systématiquement masquée (défense en profondeur). */
const SENSITIVE_KEY =
  /pass(word)?|secret|token|recovery|csrf|cookie|authorization|otp|totp|mfa_?code/i;
const REDACTED = '[MASQUÉ]';

function redact(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[PROFONDEUR]';
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      // Les indicateurs booléens (`smtpPasswordChanged: true`) restent lisibles.
      out[k] = SENSITIVE_KEY.test(k) && typeof v !== 'boolean' ? REDACTED : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

/** Sérialise les données : masquage, puis troncature (ne bloque jamais l'action auditée). */
export function serializeAuditData(data: Record<string, unknown> | undefined): string {
  const json = canonicalJson(redact(data ?? {}));
  if (json.length <= AUDIT_DATA_MAX) return json;
  return canonicalJson({ truncated: true, originalLength: json.length });
}

function computeHmac(key: Buffer, row: Omit<AuditRow, 'hmac'>): string {
  const payload = canonicalJson({
    id: row.id,
    ts: row.ts,
    user_id: row.user_id,
    action: row.action,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    ip: row.ip,
    data_json: row.data_json,
  });
  return createHmac('sha256', key)
    .update(row.prev_hmac, 'utf8')
    .update(payload, 'utf8')
    .digest('hex');
}

function hexEqual(a: string, b: string): boolean {
  return a.length === b.length && timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function truncate(value: string | null | undefined, max: number): string | null {
  if (value === undefined || value === null) return null;
  return value.length > max ? value.slice(0, max) : value;
}

export interface AuditService {
  record(tx: Tx, actor: Actor | null, event: AuditEvent): { id: number; hmac: string };
  verify(conn: DbConnection): AuditVerification;
  lastHmac(tx: Tx): string | null;
}

export function createAuditService(deps: { keystore: Keystore; clock: Clock }): AuditService {
  // Relue à chaque appel : la clé change si une restauration remplace la clé maîtresse.
  const getKey = (): Buffer => deps.keystore.subkey('audit-hmac');

  function lastHmac(tx: Tx): string | null {
    return (
      tx.get<{ hmac: string }>('SELECT hmac FROM audit_log ORDER BY id DESC LIMIT 1')?.hmac ?? null
    );
  }

  return {
    lastHmac,

    record(tx, actor, event) {
      // Identifiant explicite (AUTOINCREMENT : jamais réutilisé, même après une purge).
      const seq = tx.get<{ seq: number }>(
        "SELECT seq FROM sqlite_sequence WHERE name = 'audit_log'",
      );
      const max = tx.get<{ m: number | null }>('SELECT MAX(id) AS m FROM audit_log');
      const id = Math.max(seq?.seq ?? 0, max?.m ?? 0) + 1;
      const row: Omit<AuditRow, 'hmac'> = {
        id,
        ts: deps.clock.now().toISOString(),
        user_id: actor?.userId ?? null,
        action: event.action,
        entity_type: truncate(event.entityType, 32),
        entity_id: truncate(event.entityId === undefined ? null : String(event.entityId), 64),
        ip: truncate(event.ip, 45),
        data_json: serializeAuditData(event.data),
        prev_hmac: lastHmac(tx) ?? GENESIS_HMAC,
      };
      const hmac = computeHmac(getKey(), row);
      tx.run(
        `INSERT INTO audit_log (id, ts, user_id, action, entity_type, entity_id, ip, data_json, prev_hmac, hmac)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.id,
          row.ts,
          row.user_id,
          row.action,
          row.entity_type,
          row.entity_id,
          row.ip,
          row.data_json,
          row.prev_hmac,
          hmac,
        ],
      );
      return { id, hmac };
    },

    /**
     * Recalcule toute la chaîne. La première ligne doit partir de GENESIS, ou — après une purge —
     * du `lastPurgedHmac` consigné par une entrée `AUDIT_PURGED` (ancre de vérification).
     */
    verify(conn) {
      const stmt = conn.prepare(
        'SELECT id, ts, user_id, action, entity_type, entity_id, ip, data_json, prev_hmac, hmac FROM audit_log ORDER BY id',
      );
      const anchors = new Set<string>([GENESIS_HMAC]);
      const purged = conn
        .prepare("SELECT data_json FROM audit_log WHERE action = 'AUDIT_PURGED'")
        .all() as { data_json: string }[];
      for (const p of purged) {
        try {
          const d = JSON.parse(p.data_json) as { lastPurgedHmac?: unknown };
          if (typeof d.lastPurgedHmac === 'string') anchors.add(d.lastPurgedHmac);
        } catch {
          /* ligne altérée : détectée par le HMAC ci-dessous */
        }
      }

      let prev: string | null = null;
      let checked = 0;
      for (const raw of stmt.iterate()) {
        const row = raw as unknown as AuditRow;
        const chained = prev === null ? anchors.has(row.prev_hmac) : hexEqual(row.prev_hmac, prev);
        if (!chained || !hexEqual(computeHmac(getKey(), row), row.hmac)) {
          return { ok: false, checked, firstBrokenId: row.id };
        }
        prev = row.hmac;
        checked++;
      }
      return prev === null ? { ok: true, checked } : { ok: true, checked, lastHmac: prev };
    },
  };
}
