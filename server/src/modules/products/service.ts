import type { z } from 'zod';
import type { Paged, ProductState } from '@gestion-stock/shared';
import type {
  AddBarcodeInput,
  Barcode,
  CreateProductInput,
  ProductDetail,
  ProductListItem as ProductListItemSchema,
  ProductListQuery,
  UpdateProductInput,
} from '@gestion-stock/shared/schemas/catalog';
import type { AppDeps } from '../../app.js';
import type { Tx } from '../../db/tx.js';
import { AppError } from '../../errors.js';
import type { Actor } from '../../types.js';
import { insertBarcode, prepareBarcode } from './barcodes.js';
import { addDays, escapeLike, localToday, maxExpiryTier, normalizeSearch } from './support.js';

type ListQuery = z.output<typeof ProductListQuery>;
type Detail = z.infer<typeof ProductDetail>;
type ProductListItem = z.infer<typeof ProductListItemSchema>;

interface BaseRow {
  id: number;
  name: string;
  category_id: number;
  category_name: string;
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
  notes: string | null;
  is_archived: number;
  version: number;
  created_at: string;
  updated_at: string;
  total_qty: number;
  nearest_expiry: string | null;
  state: ProductState;
}

/**
 * Sélection commune liste/détail : quantités agrégées et état synthétique.
 * Q = stock des lots non périmés (01-besoins §5.1) ; priorité d'état : PERIME > RUPTURE >
 * STOCK_BAS > PEREMPTION_PROCHE > OK. Paramètres nommés : `$today`, `$soon`.
 */
const BASE_SQL = `
SELECT * FROM (
  SELECT p.*, c.name AS category_name, agg.total_qty, agg.valid_qty, agg.nearest_expiry,
    CASE
      WHEN agg.has_expired = 1 THEN 'PERIME'
      WHEN agg.valid_qty = 0 AND p.sample = 0 AND (p.low_threshold > 0 OR p.had_stock = 1) THEN 'RUPTURE'
      WHEN agg.valid_qty > 0 AND agg.valid_qty <= p.low_threshold THEN 'STOCK_BAS'
      WHEN agg.nearest_valid_expiry IS NOT NULL AND agg.nearest_valid_expiry <= $soon THEN 'PEREMPTION_PROCHE'
      ELSE 'OK'
    END AS state
  FROM products p
  JOIN categories c ON c.id = p.category_id
  JOIN (
    SELECT p2.id AS pid,
      COALESCE(SUM(sl.quantity), 0) AS total_qty,
      COALESCE(SUM(CASE WHEN l.expiry_date IS NULL OR l.expiry_date >= $today THEN sl.quantity END), 0) AS valid_qty,
      MIN(CASE WHEN sl.quantity > 0 THEN l.expiry_date END) AS nearest_expiry,
      MIN(CASE WHEN sl.quantity > 0 AND l.expiry_date >= $today THEN l.expiry_date END) AS nearest_valid_expiry,
      MAX(CASE WHEN sl.quantity > 0 AND l.expiry_date < $today THEN 1 ELSE 0 END) AS has_expired
    FROM products p2
    LEFT JOIN lots l ON l.product_id = p2.id
    LEFT JOIN stock_lines sl ON sl.lot_id = l.id
    GROUP BY p2.id
  ) agg ON agg.pid = p.id
) q`;

const DETAIL_SQL = `${BASE_SQL} WHERE q.id = $id`;

const SORTS: Record<string, string> = {
  name: 'q.name_search',
  totalQty: 'q.total_qty',
  category: 'q.category_name COLLATE NOCASE',
};

const flag = (v: boolean): number => (v ? 1 : 0);

export function createProductsService(deps: AppDeps) {
  function dateParams(tx: Tx): { $today: string; $soon: string } {
    const today = localToday(tx, deps.clock);
    return { $today: today, $soon: addDays(today, maxExpiryTier(tx)) };
  }

  function barcodesOf(tx: Tx, productId: number): Barcode[] {
    return tx
      .all<{ id: number; type: Barcode['type']; value: string; normalized: string }>(
        'SELECT id, type, value, normalized FROM barcodes WHERE product_id = ? ORDER BY id',
        [productId],
      )
      .map((r) => ({ id: r.id, type: r.type, value: r.value, normalized: r.normalized }));
  }

  function detail(tx: Tx, id: number): Detail {
    const r = tx.get<BaseRow>(DETAIL_SQL, { ...dateParams(tx), $id: id });
    if (!r) throw AppError.of('NOT_FOUND');
    const lines = tx.all<{
      lot_id: number;
      lot_number: string;
      expiry_date: string | null;
      location_id: number;
      location_name: string;
      location_type: Detail['stockLines'][number]['location']['type'];
      quantity: number;
    }>(
      `SELECT l.id AS lot_id, l.lot_number, l.expiry_date, loc.id AS location_id,
              loc.name AS location_name, loc.type AS location_type, sl.quantity
       FROM stock_lines sl
       JOIN lots l ON l.id = sl.lot_id
       JOIN locations loc ON loc.id = sl.location_id
       WHERE l.product_id = ? AND sl.quantity > 0
       ORDER BY l.expiry_date IS NULL, l.expiry_date, l.id, loc.name COLLATE NOCASE`,
      [id],
    );
    return {
      id: r.id,
      name: r.name,
      category: { id: r.category_id, name: r.category_name },
      stockUnit: r.stock_unit,
      packSize: r.pack_size,
      lowThreshold: r.low_threshold,
      targetQty: r.target_qty,
      supplier: r.supplier,
      tracksLot: r.tracks_lot === 1,
      expiryRequired: r.expiry_required === 1,
      coldChain: r.cold_chain === 1,
      narcotic: r.narcotic === 1,
      sample: r.sample === 1,
      hadStock: r.had_stock === 1,
      notes: r.notes,
      isArchived: r.is_archived === 1,
      version: r.version,
      totalQty: r.total_qty,
      state: r.state,
      barcodes: barcodesOf(tx, id),
      stockLines: lines.map((l) => ({
        lotId: l.lot_id,
        lotNumber: l.lot_number,
        expiryDate: l.expiry_date,
        location: { id: l.location_id, name: l.location_name, type: l.location_type },
        quantity: l.quantity,
      })),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  /** Valeurs auditées (sans contenu volumineux). */
  function snapshot(d: Detail): Record<string, unknown> {
    return {
      name: d.name,
      categoryId: d.category.id,
      stockUnit: d.stockUnit,
      packSize: d.packSize,
      lowThreshold: d.lowThreshold,
      targetQty: d.targetQty,
      supplier: d.supplier,
      tracksLot: d.tracksLot,
      expiryRequired: d.expiryRequired,
      coldChain: d.coldChain,
      narcotic: d.narcotic,
      sample: d.sample,
      notes: d.notes,
    };
  }

  function requireCategory(
    tx: Tx,
    id: number,
  ): {
    default_tracks_lot: number;
    default_expiry_required: number;
    is_archived: number;
  } {
    const c = tx.get<{
      default_tracks_lot: number;
      default_expiry_required: number;
      is_archived: number;
    }>(
      'SELECT default_tracks_lot, default_expiry_required, is_archived FROM categories WHERE id = ?',
      [id],
    );
    if (!c)
      throw AppError.of('VALIDATION_ERROR', undefined, {
        fields: { categoryId: 'Catégorie inconnue' },
      });
    return c;
  }

  return {
    list(query: ListQuery): Paged<ProductListItem> {
      const tx = deps.read;
      const params: Record<string, string | number> = { ...dateParams(tx) };
      const where: string[] = [];
      if (!query.includeArchived) where.push('q.is_archived = 0');
      if (query.categoryId !== undefined) {
        where.push('q.category_id = $categoryId');
        params['$categoryId'] = query.categoryId;
      }
      if (query.state) {
        where.push('q.state = $state');
        params['$state'] = query.state;
      }
      if (query.locationId !== undefined) {
        where.push(`EXISTS (SELECT 1 FROM stock_lines sl JOIN lots l ON l.id = sl.lot_id
          WHERE l.product_id = q.id AND sl.location_id = $locationId AND sl.quantity > 0)`);
        params['$locationId'] = query.locationId;
      }
      const q = query.q?.trim();
      if (q) {
        const terms = normalizeSearch(q).split(' ').filter(Boolean).slice(0, 8);
        const likes = terms.map((t, i) => {
          params[`$t${i}`] = `%${escapeLike(t)}%`;
          return `q.name_search LIKE $t${i} ESCAPE '\\'`;
        });
        params['$rawq'] = q;
        params['$intq'] = `INT:${q}`;
        // Un code-barres exact (valeur saisie ou GTIN-14 normalisé) retrouve aussi le produit.
        params['$gtinq'] = /^\d{8,14}$/.test(q) ? q.padStart(14, '0') : '';
        const barcodeMatch = `EXISTS (SELECT 1 FROM barcodes b WHERE b.product_id = q.id
          AND (b.value = $rawq OR b.normalized = $intq OR b.normalized = $gtinq))`;
        where.push(`((${likes.length ? likes.join(' AND ') : '1'}) OR ${barcodeMatch})`);
      }
      const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';
      const sortKey = query.sort?.key ?? 'name';
      const sortCol = Object.hasOwn(SORTS, sortKey) ? (SORTS[sortKey] as string) : 'q.name_search';
      const dir = query.sort?.desc ? 'DESC' : 'ASC';
      // Fragments issus de listes blanches ; toutes les valeurs sont des paramètres nommés.
      const countSql = `SELECT COUNT(*) AS n FROM (${BASE_SQL}${whereSql}) c`;
      const pageSql = `${BASE_SQL}${whereSql} ORDER BY ${sortCol} ${dir}, q.id ASC LIMIT $limit OFFSET $offset`;
      const count = tx.get<{ n: number }>(countSql, params)?.n ?? 0;
      const rows = tx.all<BaseRow>(pageSql, {
        ...params,
        $limit: query.pageSize,
        $offset: (query.page - 1) * query.pageSize,
      });
      return {
        items: rows.map((r) => ({
          id: r.id,
          name: r.name,
          category: { id: r.category_id, name: r.category_name },
          stockUnit: r.stock_unit,
          totalQty: r.total_qty,
          lowThreshold: r.low_threshold,
          state: r.state,
          nearestExpiry: r.nearest_expiry,
          coldChain: r.cold_chain === 1,
          narcotic: r.narcotic === 1,
          sample: r.sample === 1,
          isArchived: r.is_archived === 1,
        })),
        total: count,
        page: query.page,
        pageSize: query.pageSize,
      };
    },

    get(id: number): Detail {
      return detail(deps.read, id);
    },

    create(actor: Actor, input: z.output<typeof CreateProductInput>, ip: string): Detail {
      return deps.withTx((tx) => {
        const cat = requireCategory(tx, input.categoryId);
        if (cat.is_archived === 1) {
          throw AppError.of('VALIDATION_ERROR', undefined, {
            fields: { categoryId: 'Catégorie archivée' },
          });
        }
        const prepared = input.barcodes.map((b) => prepareBarcode(b.value, b.type));
        const now = deps.clock.now().toISOString();
        const id = tx.run(
          `INSERT INTO products (name, name_search, category_id, stock_unit, pack_size, low_threshold,
             target_qty, supplier, tracks_lot, expiry_required, cold_chain, narcotic, sample, notes,
             created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            input.name,
            normalizeSearch(input.name),
            input.categoryId,
            input.stockUnit,
            input.packSize,
            input.lowThreshold,
            input.targetQty,
            input.supplier ?? null,
            input.tracksLot === undefined ? cat.default_tracks_lot : flag(input.tracksLot),
            input.expiryRequired === undefined
              ? cat.default_expiry_required
              : flag(input.expiryRequired),
            flag(input.coldChain),
            flag(input.narcotic),
            flag(input.sample),
            input.notes ?? null,
            actor.userId,
            now,
            now,
          ],
        ).lastInsertRowid;
        for (const b of prepared) {
          const { id: barcodeId } = insertBarcode(tx, id, b, now);
          deps.audit.record(tx, actor, {
            action: 'BARCODE_ADDED',
            entityType: 'product',
            entityId: id,
            ip,
            data: { barcodeId, type: b.type, normalized: b.normalized },
          });
        }
        const created = detail(tx, id);
        deps.audit.record(tx, actor, {
          action: 'PRODUCT_CREATED',
          entityType: 'product',
          entityId: id,
          ip,
          data: { after: snapshot(created) },
        });
        deps.alerts.onStockChanged(tx, [id]);
        return created;
      });
    },

    update(
      actor: Actor,
      id: number,
      input: z.output<typeof UpdateProductInput>,
      ip: string,
    ): Detail {
      return deps.withTx((tx) => {
        const before = detail(tx, id);
        if (before.version !== input.version) {
          throw AppError.of('VERSION_CONFLICT', { currentVersion: before.version });
        }
        if (input.categoryId !== undefined && input.categoryId !== before.category.id) {
          const cat = requireCategory(tx, input.categoryId);
          if (cat.is_archived === 1) {
            throw AppError.of('VALIDATION_ERROR', undefined, {
              fields: { categoryId: 'Catégorie archivée' },
            });
          }
        }
        const pick = <T>(v: T | undefined, cur: T): T => (v === undefined ? cur : v);
        const name = pick(input.name, before.name);
        const res = tx.run(
          `UPDATE products SET name = ?, name_search = ?, category_id = ?, stock_unit = ?, pack_size = ?,
             low_threshold = ?, target_qty = ?, supplier = ?, tracks_lot = ?, expiry_required = ?,
             cold_chain = ?, narcotic = ?, sample = ?, notes = ?, version = version + 1, updated_at = ?
           WHERE id = ? AND version = ?`,
          [
            name,
            normalizeSearch(name),
            pick(input.categoryId, before.category.id),
            pick(input.stockUnit, before.stockUnit),
            pick(input.packSize, before.packSize),
            pick(input.lowThreshold, before.lowThreshold),
            pick(input.targetQty, before.targetQty),
            pick(input.supplier, before.supplier),
            flag(pick(input.tracksLot, before.tracksLot)),
            flag(pick(input.expiryRequired, before.expiryRequired)),
            flag(pick(input.coldChain, before.coldChain)),
            flag(pick(input.narcotic, before.narcotic)),
            flag(pick(input.sample, before.sample)),
            pick(input.notes, before.notes),
            deps.clock.now().toISOString(),
            id,
            input.version,
          ],
        );
        if (res.changes !== 1) throw AppError.of('VERSION_CONFLICT');
        const after = detail(tx, id);
        const b = snapshot(before);
        const a = snapshot(after);
        const changed = Object.keys(a).filter((k) => a[k] !== b[k]);
        deps.audit.record(tx, actor, {
          action: 'PRODUCT_UPDATED',
          entityType: 'product',
          entityId: id,
          ip,
          data: {
            before: Object.fromEntries(changed.map((k) => [k, b[k]])),
            after: Object.fromEntries(changed.map((k) => [k, a[k]])),
          },
        });
        deps.alerts.onStockChanged(tx, [id]);
        return after;
      });
    },

    setArchived(actor: Actor, id: number, archived: boolean, ip: string): undefined {
      deps.withTx((tx) => {
        const cur = tx.get<{ is_archived: number }>(
          'SELECT is_archived FROM products WHERE id = ?',
          [id],
        );
        if (!cur) throw AppError.of('NOT_FOUND');
        if (cur.is_archived === flag(archived)) return;
        tx.run(
          'UPDATE products SET is_archived = ?, version = version + 1, updated_at = ? WHERE id = ?',
          [flag(archived), deps.clock.now().toISOString(), id],
        );
        deps.audit.record(tx, actor, {
          action: archived ? 'PRODUCT_ARCHIVED' : 'PRODUCT_UNARCHIVED',
          entityType: 'product',
          entityId: id,
          ip,
        });
        deps.alerts.onStockChanged(tx, [id]);
      });
    },

    addBarcode(
      actor: Actor,
      productId: number,
      input: z.output<typeof AddBarcodeInput>,
      ip: string,
    ): Barcode {
      return deps.withTx((tx) => {
        if (!tx.get('SELECT 1 AS x FROM products WHERE id = ?', [productId])) {
          throw AppError.of('NOT_FOUND');
        }
        const b = prepareBarcode(input.value, input.type);
        const { id } = insertBarcode(tx, productId, b, deps.clock.now().toISOString());
        deps.audit.record(tx, actor, {
          action: 'BARCODE_ADDED',
          entityType: 'product',
          entityId: productId,
          ip,
          data: { barcodeId: id, type: b.type, normalized: b.normalized },
        });
        return { id, type: b.type, value: b.value, normalized: b.normalized };
      });
    },

    removeBarcode(actor: Actor, productId: number, barcodeId: number, ip: string): undefined {
      deps.withTx((tx) => {
        const b = tx.get<{ type: string; normalized: string }>(
          'SELECT type, normalized FROM barcodes WHERE id = ? AND product_id = ?',
          [barcodeId, productId],
        );
        if (!b) throw AppError.of('NOT_FOUND');
        tx.run('DELETE FROM barcodes WHERE id = ?', [barcodeId]);
        deps.audit.record(tx, actor, {
          action: 'BARCODE_REMOVED',
          entityType: 'product',
          entityId: productId,
          ip,
          data: { barcodeId, type: b.type, normalized: b.normalized },
        });
      });
    },
  };
}
