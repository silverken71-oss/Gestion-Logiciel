/**
 * Moteur d'alertes (§6) : `computeAlerts` (pur, shared) + `reconcile`, appelés dans la transaction
 * de chaque opération de stock (`onStockChanged`), au démarrage et par le job quotidien.
 */
import { computeAlerts, localDate } from '@gestion-stock/shared/domain/alert-rules';
import type { AlertSeverity, AlertStatus, AlertType, Paged } from '@gestion-stock/shared';
import type { Alert } from '@gestion-stock/shared/schemas/alerts';
import type { Tx } from '../../db/tx.js';
import { systemClock, type Clock } from '../../types.js';
import { reconcile, type ReconcileResult } from './reconcile.js';
import { loadSnapshot, readAlertSettings } from './snapshot.js';

export interface AlertListFilter {
  status?: AlertStatus | undefined;
  type?: AlertType | undefined;
  severity?: AlertSeverity | undefined;
  page: number;
  pageSize: number;
}

export interface AlertSummaryResult {
  critical: number;
  warning: number;
  info: number;
  byType: Partial<Record<AlertType, number>>;
}

export interface AlertsService {
  /** Appelé dans la transaction de chaque opération de stock, avec les produits touchés. */
  onStockChanged(tx: Tx, productIds: readonly number[]): void;
  /** Recalcul complet (démarrage, job quotidien, POST /alerts/recompute, modif. des paliers). */
  recomputeAll(tx: Tx): ReconcileResult;
  list(tx: Tx, filter: AlertListFilter): Paged<Alert>;
  summary(tx: Tx): AlertSummaryResult;
}

interface AlertRow {
  id: number;
  type: AlertType;
  severity: AlertSeverity;
  status: AlertStatus;
  tier_days: number | null;
  details_json: string;
  first_detected_at: string;
  last_detected_at: string;
  last_changed_at: string;
  resolved_at: string | null;
  product_id: number | null;
  product_name: string | null;
  lot_id: number | null;
  lot_number: string | null;
  expiry_date: string | null;
  location_id: number | null;
  location_name: string | null;
}

function parseDetails(json: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(json);
    return v !== null && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function createAlertsService(deps: { clock?: Clock } = {}): AlertsService {
  const clock = deps.clock ?? systemClock;

  function recompute(tx: Tx, productIds?: readonly number[]): ReconcileResult {
    const now = clock.now();
    const settings = readAlertSettings(tx);
    const snapshot = loadSnapshot(tx, productIds);
    const desired = computeAlerts(snapshot, localDate(now, settings.timezone), settings);
    if (!productIds) return reconcile(tx, desired, { all: true }, now);
    return reconcile(
      tx,
      desired,
      { productIds, locationIds: snapshot.kits.map((k) => k.locationId) },
      now,
    );
  }

  return {
    onStockChanged(tx, productIds) {
      if (productIds.length === 0) return;
      recompute(tx, productIds);
    },

    recomputeAll(tx) {
      return recompute(tx);
    },

    list(tx, f) {
      // Filtres optionnels : SQL statique, `NULL` = pas de filtre.
      const filters = [f.status ?? null, f.type ?? null, f.severity ?? null];
      const total =
        tx.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM alerts a
            WHERE (?1 IS NULL OR a.status = ?1) AND (?2 IS NULL OR a.type = ?2)
              AND (?3 IS NULL OR a.severity = ?3)`,
          filters,
        )?.n ?? 0;
      const rows = tx.all<AlertRow>(
        `SELECT a.id, a.type, a.severity, a.status, a.tier_days, a.details_json, a.first_detected_at,
                a.last_detected_at, a.last_changed_at, a.resolved_at,
                a.product_id, p.name AS product_name,
                a.lot_id, l.lot_number, l.expiry_date,
                a.location_id, loc.name AS location_name
           FROM alerts a
           LEFT JOIN products p ON p.id = a.product_id
           LEFT JOIN lots l ON l.id = a.lot_id
           LEFT JOIN locations loc ON loc.id = a.location_id
          WHERE (?1 IS NULL OR a.status = ?1) AND (?2 IS NULL OR a.type = ?2)
            AND (?3 IS NULL OR a.severity = ?3)
          ORDER BY CASE a.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
                   a.last_changed_at DESC, a.id DESC
          LIMIT ?4 OFFSET ?5`,
        [...filters, f.pageSize, (f.page - 1) * f.pageSize],
      );
      return {
        items: rows.map((r): Alert => ({
          id: r.id,
          type: r.type,
          severity: r.severity,
          status: r.status,
          product: r.product_id !== null ? { id: r.product_id, name: r.product_name ?? '' } : null,
          lot:
            r.lot_id !== null
              ? { id: r.lot_id, lotNumber: r.lot_number ?? '', expiryDate: r.expiry_date }
              : null,
          location:
            r.location_id !== null ? { id: r.location_id, name: r.location_name ?? '' } : null,
          tierDays: r.tier_days,
          details: parseDetails(r.details_json),
          firstDetectedAt: r.first_detected_at,
          lastDetectedAt: r.last_detected_at,
          lastChangedAt: r.last_changed_at,
          resolvedAt: r.resolved_at,
        })),
        total,
        page: f.page,
        pageSize: f.pageSize,
      };
    },

    summary(tx) {
      const out: AlertSummaryResult = { critical: 0, warning: 0, info: 0, byType: {} };
      for (const r of tx.all<{ type: AlertType; severity: AlertSeverity; n: number }>(
        `SELECT type, severity, COUNT(*) AS n FROM alerts WHERE status = 'ACTIVE' GROUP BY type, severity`,
      )) {
        out[r.severity] += r.n;
        out.byType[r.type] = (out.byType[r.type] ?? 0) + r.n;
      }
      return out;
    },
  };
}
