/**
 * Accès aux données du stock : requêtes préparées statiques uniquement (§5.6).
 * Les filtres optionnels utilisent le motif `(:x IS NULL OR col = :x)` (pas de SQL dynamique).
 */
import type { LocationType, MovementReason, MovementType } from '@gestion-stock/shared';
import type { Movement } from '@gestion-stock/shared/schemas/stock';
import type { FefoLot } from '@gestion-stock/shared/domain/fefo';
import type { Tx } from '../../db/tx.js';
import { AppError } from '../../errors.js';

export interface ProductRow {
  id: number;
  name: string;
  stock_unit: string;
  pack_size: number;
  low_threshold: number;
  target_qty: number;
  supplier: string | null;
  tracks_lot: number;
  expiry_required: number;
  cold_chain: number;
  narcotic: number;
  sample: number;
  had_stock: number;
  is_archived: number;
  category_id: number;
}

export interface LocationRow {
  id: number;
  name: string;
  type: LocationType;
  is_archived: number;
  check_period_days: number | null;
}

export interface LotRow {
  id: number;
  product_id: number;
  lot_number: string;
  expiry_date: string | null;
  first_received_at: string;
}

export function getProduct(tx: Tx, id: number): ProductRow | undefined {
  return tx.get<ProductRow>(
    `SELECT id, name, stock_unit, pack_size, low_threshold, target_qty, supplier, tracks_lot,
            expiry_required, cold_chain, narcotic, sample, had_stock, is_archived, category_id
       FROM products WHERE id = ?`,
    [id],
  );
}

export function getLocation(tx: Tx, id: number): LocationRow | undefined {
  return tx.get<LocationRow>(
    'SELECT id, name, type, is_archived, check_period_days FROM locations WHERE id = ?',
    [id],
  );
}

export function getLot(tx: Tx, id: number): LotRow | undefined {
  return tx.get<LotRow>(
    'SELECT id, product_id, lot_number, expiry_date, first_received_at FROM lots WHERE id = ?',
    [id],
  );
}

export function requireProduct(tx: Tx, id: number, field = 'productId'): ProductRow {
  const p = getProduct(tx, id);
  if (!p)
    throw AppError.of(
      'NOT_FOUND',
      { entity: 'product' },
      { fields: { [field]: 'Produit introuvable' } },
    );
  return p;
}

export function requireLocation(tx: Tx, id: number, field = 'locationId'): LocationRow {
  const l = getLocation(tx, id);
  if (!l)
    throw AppError.of(
      'NOT_FOUND',
      { entity: 'location' },
      { fields: { [field]: 'Emplacement introuvable' } },
    );
  return l;
}

export function requireLot(tx: Tx, id: number, field = 'lotId'): LotRow {
  const l = getLot(tx, id);
  if (!l)
    throw AppError.of('NOT_FOUND', { entity: 'lot' }, { fields: { [field]: 'Lot introuvable' } });
  return l;
}

/** Retrouve le lot (produit, numéro, péremption) ou le crée (identité §3 `lots_identity`). */
export function findOrCreateLot(
  tx: Tx,
  productId: number,
  lotNumber: string,
  expiryDate: string | null,
  receivedAt: string,
  now: string,
): LotRow {
  const existing = tx.get<LotRow>(
    `SELECT id, product_id, lot_number, expiry_date, first_received_at FROM lots
      WHERE product_id = ? AND lot_number = ? AND COALESCE(expiry_date, '') = COALESCE(?, '')`,
    [productId, lotNumber, expiryDate],
  );
  if (existing) return existing;
  const id = tx.run(
    `INSERT INTO lots (product_id, lot_number, expiry_date, first_received_at, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [productId, lotNumber, expiryDate, receivedAt, now],
  ).lastInsertRowid;
  return {
    id,
    product_id: productId,
    lot_number: lotNumber,
    expiry_date: expiryDate,
    first_received_at: receivedAt,
  };
}

export function stockQty(tx: Tx, lotId: number, locationId: number): number {
  return (
    tx.get<{ quantity: number }>(
      'SELECT quantity FROM stock_lines WHERE lot_id = ? AND location_id = ?',
      [lotId, locationId],
    )?.quantity ?? 0
  );
}

/** Lots d'un produit présents (> 0) à un emplacement, au format FEFO. */
export function lotsAtLocation(tx: Tx, productId: number, locationId: number): FefoLot[] {
  return tx.all<FefoLot>(
    `SELECT l.id AS lotId, l.lot_number AS lotNumber, l.expiry_date AS expiryDate,
            l.first_received_at AS firstReceivedAt, s.quantity AS quantity
       FROM stock_lines s JOIN lots l ON l.id = s.lot_id
      WHERE l.product_id = ? AND s.location_id = ? AND s.quantity > 0`,
    [productId, locationId],
  );
}

export interface NewMovement {
  operationId: string;
  lineNo: number;
  type: MovementType;
  lotId: number;
  from: number | null;
  to: number | null;
  quantity: number;
  reason: MovementReason | null;
  note: string | null;
  fefoOverride?: boolean;
  cancels?: number | null;
  inventorySessionId?: number | null;
  userId: number;
  occurredAt: string;
  createdAt: string;
}

/** Seule voie d'écriture du stock : les triggers appliquent et contrôlent le mouvement. */
export function insertMovement(tx: Tx, m: NewMovement): number {
  return tx.run(
    `INSERT INTO movements (operation_id, line_no, type, lot_id, from_location_id, to_location_id, quantity,
       reason, note, fefo_override, cancels_movement_id, inventory_session_id, user_id, occurred_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      m.operationId,
      m.lineNo,
      m.type,
      m.lotId,
      m.from,
      m.to,
      m.quantity,
      m.reason,
      m.note === '' ? null : m.note,
      m.fefoOverride ? 1 : 0,
      m.cancels ?? null,
      m.inventorySessionId ?? null,
      m.userId,
      m.occurredAt,
      m.createdAt,
    ],
  ).lastInsertRowid;
}

// ---- Lecture des mouvements ----

interface MovementRow {
  id: number;
  operation_id: string;
  line_no: number;
  type: MovementType;
  product_id: number;
  product_name: string;
  lot_id: number;
  lot_number: string;
  expiry_date: string | null;
  from_id: number | null;
  from_name: string | null;
  to_id: number | null;
  to_name: string | null;
  quantity: number;
  reason: MovementReason | null;
  note: string | null;
  fefo_override: number;
  cancels_movement_id: number | null;
  cancelled_by: number | null;
  inventory_session_id: number | null;
  user_id: number;
  user_name: string;
  occurred_at: string;
  created_at: string;
}

const MOVEMENT_SELECT = `
SELECT m.id, m.operation_id, m.line_no, m.type, p.id AS product_id, p.name AS product_name,
       l.id AS lot_id, l.lot_number, l.expiry_date,
       fl.id AS from_id, fl.name AS from_name, tl.id AS to_id, tl.name AS to_name,
       m.quantity, m.reason, m.note, m.fefo_override, m.cancels_movement_id,
       (SELECT c.id FROM movements c WHERE c.cancels_movement_id = m.id) AS cancelled_by,
       m.inventory_session_id, u.id AS user_id, u.display_name AS user_name, m.occurred_at, m.created_at
  FROM movements m
  JOIN lots l ON l.id = m.lot_id
  JOIN products p ON p.id = l.product_id
  JOIN users u ON u.id = m.user_id
  LEFT JOIN locations fl ON fl.id = m.from_location_id
  LEFT JOIN locations tl ON tl.id = m.to_location_id`;

function toMovement(r: MovementRow): Movement {
  return {
    id: r.id,
    operationId: r.operation_id,
    lineNo: r.line_no,
    type: r.type,
    product: { id: r.product_id, name: r.product_name },
    lot: { id: r.lot_id, lotNumber: r.lot_number, expiryDate: r.expiry_date },
    fromLocation: r.from_id === null ? null : { id: r.from_id, name: r.from_name ?? '' },
    toLocation: r.to_id === null ? null : { id: r.to_id, name: r.to_name ?? '' },
    quantity: r.quantity,
    reason: r.reason,
    note: r.note,
    fefoOverride: r.fefo_override === 1,
    cancelsMovementId: r.cancels_movement_id,
    cancelledByMovementId: r.cancelled_by,
    inventorySessionId: r.inventory_session_id,
    user: { id: r.user_id, displayName: r.user_name },
    occurredAt: r.occurred_at,
    createdAt: r.created_at,
  };
}

const BY_OPERATION_SQL = `${MOVEMENT_SELECT} WHERE m.operation_id = ? ORDER BY m.line_no`;
const BY_ID_SQL = `${MOVEMENT_SELECT} WHERE m.id = ?`;

export function movementsByOperation(tx: Tx, operationId: string): Movement[] {
  return tx.all<MovementRow>(BY_OPERATION_SQL, [operationId]).map(toMovement);
}

export function movementById(tx: Tx, id: number): Movement | undefined {
  const r = tx.get<MovementRow>(BY_ID_SQL, [id]);
  return r ? toMovement(r) : undefined;
}

export interface MovementFilters {
  productId: number | null;
  lotId: number | null;
  locationId: number | null;
  userId: number | null;
  type: MovementType | null;
  /** Bornes UTC ISO [from, to[. */
  fromTs: string | null;
  toTs: string | null;
}

const FILTER_WHERE = `
 WHERE (:productId IS NULL OR l.product_id = :productId)
   AND (:lotId IS NULL OR m.lot_id = :lotId)
   AND (:locationId IS NULL OR m.from_location_id = :locationId OR m.to_location_id = :locationId)
   AND (:userId IS NULL OR m.user_id = :userId)
   AND (:type IS NULL OR m.type = :type)
   AND (:fromTs IS NULL OR m.created_at >= :fromTs)
   AND (:toTs IS NULL OR m.created_at < :toTs)`;

const LIST_DESC_SQL = `${MOVEMENT_SELECT} ${FILTER_WHERE} ORDER BY m.created_at DESC, m.id DESC LIMIT :limit OFFSET :offset`;
const LIST_ASC_SQL = `${MOVEMENT_SELECT} ${FILTER_WHERE} ORDER BY m.created_at ASC, m.id ASC LIMIT :limit OFFSET :offset`;
const COUNT_SQL = `SELECT count(*) AS n FROM movements m JOIN lots l ON l.id = m.lot_id ${FILTER_WHERE}`;

export function listMovements(
  tx: Tx,
  f: MovementFilters,
  page: number,
  pageSize: number,
  desc: boolean,
): { items: Movement[]; total: number } {
  const params = {
    productId: f.productId,
    lotId: f.lotId,
    locationId: f.locationId,
    userId: f.userId,
    type: f.type,
    fromTs: f.fromTs,
    toTs: f.toTs,
  };
  const total = tx.get<{ n: number }>(COUNT_SQL, params)?.n ?? 0;
  const rows = tx.all<MovementRow>(desc ? LIST_DESC_SQL : LIST_ASC_SQL, {
    ...params,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  return { items: rows.map(toMovement), total };
}
