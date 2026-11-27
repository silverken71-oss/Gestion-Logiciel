/**
 * Contrôles d'intégrité (§3, `GET /system/integrity`, job nocturne) :
 * 1. `PRAGMA integrity_check` ; 2. `PRAGMA foreign_key_check` ;
 * 3. rapprochement `stock_lines.quantity = Σ(entrées) − Σ(sorties)` recalculé depuis `movements`.
 */
import type { IntegrityReport } from '@gestion-stock/shared/schemas/system';
import type { DbConnection } from './connection.js';

const STOCK_RECONCILIATION_SQL = `
WITH flows AS (
  SELECT lot_id, to_location_id AS location_id, quantity AS q FROM movements WHERE to_location_id IS NOT NULL
  UNION ALL
  SELECT lot_id, from_location_id, -quantity FROM movements WHERE from_location_id IS NOT NULL
),
expected AS (SELECT lot_id, location_id, SUM(q) AS qty FROM flows GROUP BY lot_id, location_id)
SELECT s.lot_id AS lotId, s.location_id AS locationId, s.quantity AS stored, COALESCE(e.qty, 0) AS expected
  FROM stock_lines s LEFT JOIN expected e ON e.lot_id = s.lot_id AND e.location_id = s.location_id
 WHERE s.quantity <> COALESCE(e.qty, 0)
UNION ALL
SELECT e.lot_id, e.location_id, 0, e.qty
  FROM expected e LEFT JOIN stock_lines s ON s.lot_id = e.lot_id AND s.location_id = e.location_id
 WHERE s.lot_id IS NULL AND e.qty <> 0
ORDER BY 1, 2`;

export function checkIntegrity(conn: DbConnection): IntegrityReport {
  const integrity = (conn.prepare('PRAGMA integrity_check').all() as Record<string, unknown>[]).map(
    (r) => String(Object.values(r)[0]),
  );
  const fk = conn.prepare('PRAGMA foreign_key_check').all();
  const stockMismatches = conn.prepare(STOCK_RECONCILIATION_SQL).all() as {
    lotId: number;
    locationId: number;
    stored: number;
    expected: number;
  }[];
  const integrityOk = integrity.length === 1 && integrity[0] === 'ok';
  return {
    ok: integrityOk && fk.length === 0 && stockMismatches.length === 0,
    integrityCheck: integrity,
    foreignKeyViolations: fk.length,
    stockMismatches,
  };
}
