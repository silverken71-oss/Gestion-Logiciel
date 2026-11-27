/**
 * Consultations du stock (lecture seule, hors transaction) : état lot × emplacement,
 * aperçu FEFO d'une sortie, liste à commander, historique des mouvements (EF-38).
 */
import type { ProductState } from '@gestion-stock/shared';
import type { z } from 'zod';
import type {
  ExitPreview,
  ExitPreviewInput,
  MovementListQuery,
  MovementList,
  OrderSuggestions,
  StockLine as StockLineSchema,
  StockLineList,
  StockQuery,
} from '@gestion-stock/shared/schemas/stock';
import { allocateFefo } from '@gestion-stock/shared/domain/fefo';
import { computeOrderSuggestions } from '@gestion-stock/shared/domain/order-suggestions';
import type { Clock } from '../../types.js';
import type { Tx } from '../../db/tx.js';
import {
  cabinetTimezone,
  daysBetween,
  expiryTiers,
  localDate,
  localMidnightUtc,
  nextDay,
} from './dates.js';
import { listMovements, lotsAtLocation, requireLocation, requireProduct } from './repo.js';

type Out<T extends z.ZodType> = z.output<T>;
type StockLine = Out<typeof StockLineSchema>;

function today(tx: Tx, clock: Clock): string {
  return localDate(clock.now(), cabinetTimezone(tx));
}

/** Stock utilisable (lots non périmés) par produit. */
function usableTotals(tx: Tx, day: string): Map<number, number> {
  const rows = tx.all<{ product_id: number; q: number }>(
    `SELECT l.product_id, SUM(s.quantity) AS q FROM stock_lines s JOIN lots l ON l.id = s.lot_id
      WHERE s.quantity > 0 AND (l.expiry_date IS NULL OR l.expiry_date >= ?)
      GROUP BY l.product_id`,
    [day],
  );
  return new Map(rows.map((r) => [r.product_id, r.q]));
}

export function previewExit(
  tx: Tx,
  clock: Clock,
  input: Out<typeof ExitPreviewInput>,
): Out<typeof ExitPreview> {
  requireProduct(tx, input.productId);
  requireLocation(tx, input.locationId);
  const alloc = allocateFefo(
    lotsAtLocation(tx, input.productId, input.locationId),
    input.quantity,
    today(tx, clock),
  );
  return { available: alloc.available, allocation: alloc.allocation };
}

interface StockRow {
  product_id: number;
  product_name: string;
  stock_unit: string;
  cold_chain: number;
  narcotic: number;
  low_threshold: number;
  lot_id: number;
  lot_number: string;
  expiry_date: string | null;
  location_id: number;
  location_name: string;
  location_type: StockLine['location']['type'];
  quantity: number;
}

const STOCK_SQL = `
SELECT p.id AS product_id, p.name AS product_name, p.stock_unit, p.cold_chain, p.narcotic, p.low_threshold,
       l.id AS lot_id, l.lot_number, l.expiry_date,
       loc.id AS location_id, loc.name AS location_name, loc.type AS location_type, s.quantity
  FROM stock_lines s
  JOIN lots l ON l.id = s.lot_id
  JOIN products p ON p.id = l.product_id
  JOIN locations loc ON loc.id = s.location_id
 WHERE s.quantity > 0
   AND (:locationId IS NULL OR s.location_id = :locationId)
   AND (:categoryId IS NULL OR p.category_id = :categoryId)
   AND (:productId IS NULL OR p.id = :productId)
   AND (:expiresBefore IS NULL OR (l.expiry_date IS NOT NULL AND l.expiry_date < :expiresBefore))
   AND (:includeExpired = 1 OR l.expiry_date IS NULL OR l.expiry_date >= :today)`;

const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });

export function listStock(
  tx: Tx,
  clock: Clock,
  q: Out<typeof StockQuery>,
): Out<typeof StockLineList> {
  const day = today(tx, clock);
  const maxTier = Math.max(0, ...expiryTiers(tx));
  const totals = usableTotals(tx, day);
  const rows = tx.all<StockRow>(STOCK_SQL, {
    locationId: q.locationId ?? null,
    categoryId: q.categoryId ?? null,
    productId: q.productId ?? null,
    expiresBefore: q.expiresBefore ?? null,
    includeExpired: q.includeExpired ? 1 : 0,
    today: day,
  });
  const lines = rows.map((r): StockLine => {
    const daysToExpiry = r.expiry_date === null ? null : daysBetween(day, r.expiry_date);
    let state: ProductState = 'OK';
    const total = totals.get(r.product_id) ?? 0;
    if (daysToExpiry !== null && daysToExpiry < 0) state = 'PERIME';
    else if (daysToExpiry !== null && daysToExpiry <= maxTier) state = 'PEREMPTION_PROCHE';
    else if (total === 0) state = 'RUPTURE';
    else if (total <= r.low_threshold) state = 'STOCK_BAS';
    return {
      product: {
        id: r.product_id,
        name: r.product_name,
        stockUnit: r.stock_unit,
        coldChain: r.cold_chain === 1,
        narcotic: r.narcotic === 1,
      },
      lot: { id: r.lot_id, lotNumber: r.lot_number, expiryDate: r.expiry_date },
      location: { id: r.location_id, name: r.location_name, type: r.location_type },
      quantity: r.quantity,
      state,
      daysToExpiry,
    };
  });
  const byExpiry = (a: StockLine, b: StockLine): number => {
    const x = a.lot.expiryDate;
    const y = b.lot.expiryDate;
    if (x === y) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return x < y ? -1 : 1;
  };
  const comparators = {
    product: (a: StockLine, b: StockLine) => collator.compare(a.product.name, b.product.name),
    expiry: byExpiry,
    location: (a: StockLine, b: StockLine) => collator.compare(a.location.name, b.location.name),
    quantity: (a: StockLine, b: StockLine) => a.quantity - b.quantity,
  };
  const sort = q.sort ?? { key: 'product' as const, desc: false };
  const primary = comparators[sort.key];
  lines.sort((a, b) => {
    const c = primary(a, b);
    if (c !== 0) return sort.desc ? -c : c;
    return (
      comparators.product(a, b) ||
      byExpiry(a, b) ||
      a.lot.id - b.lot.id ||
      a.location.id - b.location.id
    );
  });
  const start = (q.page - 1) * q.pageSize;
  return {
    items: lines.slice(start, start + q.pageSize),
    total: lines.length,
    page: q.page,
    pageSize: q.pageSize,
  };
}

/** Quantité manquante en trousses par produit (EF-62) : cible − présent non périmé. */
export function kitMissingByProduct(tx: Tx, day: string): Map<number, number> {
  const rows = tx.all<{ product_id: number; target_qty: number; present: number }>(
    `SELECT k.product_id, k.target_qty,
            COALESCE((SELECT SUM(s.quantity) FROM stock_lines s JOIN lots l ON l.id = s.lot_id
                       WHERE s.location_id = k.location_id AND l.product_id = k.product_id
                         AND (l.expiry_date IS NULL OR l.expiry_date >= ?)), 0) AS present
       FROM kit_items k JOIN locations loc ON loc.id = k.location_id
      WHERE loc.is_archived = 0 AND loc.type IN ('trousse_urgence', 'trousse_visite')`,
    [day],
  );
  const missing = new Map<number, number>();
  for (const r of rows) {
    const m = Math.max(0, r.target_qty - r.present);
    if (m > 0) missing.set(r.product_id, (missing.get(r.product_id) ?? 0) + m);
  }
  return missing;
}

export function orderSuggestions(tx: Tx, clock: Clock): Out<typeof OrderSuggestions> {
  const day = today(tx, clock);
  const totals = usableTotals(tx, day);
  const missing = kitMissingByProduct(tx, day);
  const products = tx.all<{
    id: number;
    name: string;
    stock_unit: string;
    pack_size: number;
    low_threshold: number;
    target_qty: number;
    supplier: string | null;
    sample: number;
    had_stock: number;
  }>(
    `SELECT id, name, stock_unit, pack_size, low_threshold, target_qty, supplier, sample, had_stock
       FROM products WHERE is_archived = 0 AND sample = 0`,
  );
  return {
    groups: computeOrderSuggestions(
      products.map((p) => ({
        productId: p.id,
        productName: p.name,
        stockUnit: p.stock_unit,
        packSize: p.pack_size,
        lowThreshold: p.low_threshold,
        targetQty: p.target_qty,
        supplier: p.supplier,
        sample: p.sample === 1,
        archived: false,
        hadStock: p.had_stock === 1,
        totalQty: totals.get(p.id) ?? 0,
        kitMissingQty: missing.get(p.id) ?? 0,
      })),
    ),
  };
}

/** Historique filtrable (EF-38) ; `from`/`to` = jours locaux inclus. */
export function movementHistory(
  tx: Tx,
  q: Out<typeof MovementListQuery>,
): Out<typeof MovementList> {
  const tz = cabinetTimezone(tx);
  const { items, total } = listMovements(
    tx,
    {
      productId: q.productId ?? null,
      lotId: q.lotId ?? null,
      locationId: q.locationId ?? null,
      userId: q.userId ?? null,
      type: q.type ?? null,
      fromTs: q.from ? localMidnightUtc(q.from, tz) : null,
      toTs: q.to ? localMidnightUtc(nextDay(q.to), tz) : null,
    },
    q.page,
    q.pageSize,
    q.sort ? q.sort.desc : true,
  );
  return { items, total, page: q.page, pageSize: q.pageSize };
}
