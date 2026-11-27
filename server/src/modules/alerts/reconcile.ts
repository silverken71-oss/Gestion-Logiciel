/**
 * Réconciliation des alertes désirées avec la base (§6) : déduplication par clé, aggravation,
 * résolution, réapparition = nouvelle ligne.
 */
import type { AlertSeverity } from '@gestion-stock/shared';
import { compareGravity, type DesiredAlert } from '@gestion-stock/shared/domain/alert-rules';
import type { Tx } from '../../db/tx.js';

export type ReconcileScope =
  { all: true } | { all?: false; productIds: readonly number[]; locationIds: readonly number[] };

export interface ReconcileResult {
  created: number;
  updated: number;
  resolved: number;
}

interface ActiveRow {
  id: number;
  dedup_key: string;
  product_id: number | null;
  location_id: number | null;
  tier_days: number | null;
  severity: AlertSeverity;
}

export function inScope(
  scope: ReconcileScope,
  a: { productId: number | null; locationId: number | null },
): boolean {
  if (scope.all) return true;
  if (a.productId !== null) return scope.productIds.includes(a.productId);
  return a.locationId !== null && scope.locationIds.includes(a.locationId);
}

export function reconcile(
  tx: Tx,
  desired: readonly DesiredAlert[],
  scope: ReconcileScope,
  now: Date,
): ReconcileResult {
  const ts = now.toISOString();
  const result: ReconcileResult = { created: 0, updated: 0, resolved: 0 };
  const wanted = new Map<string, DesiredAlert>();
  for (const d of desired) if (inScope(scope, d)) wanted.set(d.dedupKey, d);

  const existing = new Map<string, ActiveRow>();
  for (const row of tx.all<ActiveRow>(
    `SELECT id, dedup_key, product_id, location_id, tier_days, severity
       FROM alerts WHERE status = 'ACTIVE'`,
  )) {
    if (inScope(scope, { productId: row.product_id, locationId: row.location_id })) {
      existing.set(row.dedup_key, row);
    }
  }

  for (const row of existing.values()) {
    const d = wanted.get(row.dedup_key);
    if (!d) {
      tx.run(`UPDATE alerts SET status = 'RESOLUE', resolved_at = ? WHERE id = ?`, [ts, row.id]);
      result.resolved++;
      continue;
    }
    const detailsJson = JSON.stringify(d.details);
    const gravity = compareGravity(
      { severity: row.severity, tierDays: row.tier_days },
      { severity: d.severity, tierDays: d.tierDays },
    );
    if (row.severity !== d.severity || row.tier_days !== d.tierDays) {
      // Aggravation : à notifier (last_changed_at) ; atténuation : mise à jour silencieuse.
      tx.run(
        `UPDATE alerts SET tier_days = ?, severity = ?, details_json = ?, last_detected_at = ?,
                last_changed_at = CASE WHEN ? > 0 THEN ? ELSE last_changed_at END
          WHERE id = ?`,
        [d.tierDays, d.severity, detailsJson, ts, gravity, ts, row.id],
      );
      result.updated++;
    } else {
      tx.run(`UPDATE alerts SET details_json = ?, last_detected_at = ? WHERE id = ?`, [
        detailsJson,
        ts,
        row.id,
      ]);
    }
  }

  for (const d of wanted.values()) {
    if (existing.has(d.dedupKey)) continue;
    tx.run(
      `INSERT INTO alerts (type, dedup_key, product_id, lot_id, location_id, tier_days, severity, status,
                           details_json, first_detected_at, last_detected_at, last_changed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?)`,
      [
        d.type,
        d.dedupKey,
        d.productId,
        d.lotId,
        d.locationId,
        d.tierDays,
        d.severity,
        JSON.stringify(d.details),
        ts,
        ts,
        ts,
      ],
    );
    result.created++;
  }
  return result;
}
