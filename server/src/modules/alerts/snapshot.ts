/** Chargement de l'instantané (produits, stock, trousses) et des réglages utiles aux alertes. */
import {
  SETTINGS_DEFAULTS,
  SETTINGS_DEFINITIONS,
  type SettingKey,
} from '@gestion-stock/shared/schemas/settings';
import type {
  AlertKit,
  AlertSettings,
  AlertSnapshot,
} from '@gestion-stock/shared/domain/alert-rules';
import type { Tx } from '../../db/tx.js';

/** Lit un réglage validé ; défaut si absent ou invalide. */
export function readSetting<K extends keyof typeof SETTINGS_DEFAULTS & SettingKey>(
  tx: Tx,
  key: K,
): (typeof SETTINGS_DEFAULTS)[K] {
  const row = tx.get<{ value_json: string }>('SELECT value_json FROM settings WHERE key = ?', [
    key,
  ]);
  if (row) {
    try {
      const parsed = SETTINGS_DEFINITIONS[key].safeParse(JSON.parse(row.value_json));
      if (parsed.success) return parsed.data as (typeof SETTINGS_DEFAULTS)[K];
    } catch {
      /* valeur illisible : défaut */
    }
  }
  return SETTINGS_DEFAULTS[key];
}

export function readAlertSettings(tx: Tx): AlertSettings {
  return {
    expiryTiers: readSetting(tx, 'expiryTiers'),
    defaultKitPeriodDays: readSetting(tx, 'defaultKitPeriodDays'),
    timezone: readSetting(tx, 'timezone'),
  };
}

interface ProductRow {
  id: number;
  name: string;
  low_threshold: number;
  had_stock: number;
  sample: number;
  is_archived: number;
}
interface StockRow {
  product_id: number;
  lot_id: number;
  lot_number: string;
  expiry_date: string | null;
  location_id: number;
  quantity: number;
}

/**
 * `productIds` absent = instantané complet. Sinon : uniquement ces produits, et les trousses qui
 * les contiennent (contenu attendu ou stock), avec leur contenu limité à ces produits.
 * SQL statique : la liste d'identifiants est passée en JSON (`json_each`), jamais concaténée.
 */
export function loadSnapshot(tx: Tx, productIds?: readonly number[]): AlertSnapshot {
  const ids = productIds ? [...new Set(productIds)] : undefined;
  if (ids && ids.length === 0) return { products: [], stock: [], kits: [] };
  // `null` = tous les produits.
  const list = ids ? JSON.stringify(ids) : null;

  const products = tx
    .all<ProductRow>(
      `SELECT p.id, p.name, p.low_threshold, p.had_stock, p.sample, p.is_archived
         FROM products p
        WHERE p.is_archived = 0
          AND (?1 IS NULL OR p.id IN (SELECT value FROM json_each(?1)))`,
      [list],
    )
    .map((p) => ({
      id: p.id,
      name: p.name,
      lowThreshold: p.low_threshold,
      hadStock: p.had_stock === 1,
      sample: p.sample === 1,
      archived: p.is_archived === 1,
    }));

  const stock = tx
    .all<StockRow>(
      `SELECT l.product_id, sl.lot_id, l.lot_number, l.expiry_date, sl.location_id, sl.quantity
         FROM stock_lines sl JOIN lots l ON l.id = sl.lot_id
        WHERE sl.quantity > 0
          AND (?1 IS NULL OR l.product_id IN (SELECT value FROM json_each(?1)))`,
      [list],
    )
    .map((r) => ({
      productId: r.product_id,
      lotId: r.lot_id,
      lotNumber: r.lot_number,
      expiryDate: r.expiry_date,
      locationId: r.location_id,
      quantity: r.quantity,
    }));

  const kitRows = tx.all<{
    id: number;
    name: string;
    check_period_days: number | null;
    last_checked_at: string | null;
  }>(
    `SELECT loc.id, loc.name, loc.check_period_days,
            (SELECT MAX(checked_at) FROM kit_checks k WHERE k.location_id = loc.id) AS last_checked_at
       FROM locations loc
      WHERE loc.is_archived = 0 AND loc.type IN ('trousse_urgence','trousse_visite')
        AND (?1 IS NULL
             OR loc.id IN (SELECT location_id FROM kit_items
                            WHERE product_id IN (SELECT value FROM json_each(?1)))
             OR loc.id IN (SELECT sl.location_id FROM stock_lines sl JOIN lots l ON l.id = sl.lot_id
                            WHERE sl.quantity > 0
                              AND l.product_id IN (SELECT value FROM json_each(?1))))
      ORDER BY loc.id`,
    [list],
  );
  const kits: AlertKit[] = kitRows.map((k) => ({
    locationId: k.id,
    name: k.name,
    checkPeriodDays: k.check_period_days,
    lastCheckedAt: k.last_checked_at,
    items: tx
      .all<{ product_id: number; target_qty: number }>(
        `SELECT product_id, target_qty FROM kit_items
          WHERE location_id = ?1
            AND (?2 IS NULL OR product_id IN (SELECT value FROM json_each(?2)))`,
        [k.id, list],
      )
      .map((i) => ({ productId: i.product_id, targetQty: i.target_qty })),
  }));

  return { products, stock, kits };
}
