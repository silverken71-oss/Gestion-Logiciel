/**
 * Instantané de consultation hors ligne (§5.13, §7.1) : contenu MINIMAL en lecture seule.
 * Ni audit, ni utilisateurs, ni notes libres, ni fournisseur, ni secret, ni réglage e-mail/sauvegarde.
 */
import { createHash } from 'node:crypto';
import type { LocationType } from '@gestion-stock/shared/contracts/enums';
import {
  OFFLINE_SCHEMA_VERSION,
  type OfflineSnapshot,
} from '@gestion-stock/shared/schemas/offline';
import type { Tx } from '../../db/tx.js';
import { readSetting } from '../alerts/snapshot.js';

interface ProductRow {
  id: number;
  name: string;
  category_name: string;
  stock_unit: string;
  low_threshold: number;
  target_qty: number;
  tracks_lot: number;
  expiry_required: number;
  cold_chain: number;
  narcotic: number;
  sample: number;
  had_stock: number;
}

interface LocationRow {
  id: number;
  name: string;
  type: LocationType;
  check_period_days: number | null;
  last_check_at: string | null;
}

function readInstanceId(tx: Tx): string {
  const row = tx.get<{ value_json: string }>('SELECT value_json FROM settings WHERE key = ?', [
    'system.instanceId',
  ]);
  const parsed: unknown = row ? JSON.parse(row.value_json) : '';
  return typeof parsed === 'string' ? parsed : '';
}

export function buildOfflineSnapshot(tx: Tx, now: Date): OfflineSnapshot {
  const products = tx
    .all<ProductRow>(
      `SELECT p.id, p.name, c.name AS category_name, p.stock_unit, p.low_threshold, p.target_qty,
              p.tracks_lot, p.expiry_required, p.cold_chain, p.narcotic, p.sample, p.had_stock
         FROM products p JOIN categories c ON c.id = p.category_id
        WHERE p.is_archived = 0 ORDER BY p.id`,
    )
    .map((p) => ({
      id: p.id,
      name: p.name,
      categoryName: p.category_name,
      stockUnit: p.stock_unit,
      lowThreshold: p.low_threshold,
      targetQty: p.target_qty,
      tracksLot: p.tracks_lot === 1,
      expiryRequired: p.expiry_required === 1,
      coldChain: p.cold_chain === 1,
      narcotic: p.narcotic === 1,
      sample: p.sample === 1,
      hadStock: p.had_stock === 1,
    }));

  const barcodes = tx
    .all<{ product_id: number; normalized: string }>(
      `SELECT b.product_id, b.normalized FROM barcodes b
         JOIN products p ON p.id = b.product_id
        WHERE p.is_archived = 0 ORDER BY b.id`,
    )
    .map((b) => ({ productId: b.product_id, normalized: b.normalized }));

  const locations = tx
    .all<LocationRow>(
      `SELECT l.id, l.name, l.type, l.check_period_days,
              (SELECT MAX(checked_at) FROM kit_checks k WHERE k.location_id = l.id) AS last_check_at
         FROM locations l WHERE l.is_archived = 0 ORDER BY l.id`,
    )
    .map((l) => ({
      id: l.id,
      name: l.name,
      type: l.type,
      checkPeriodDays: l.check_period_days,
      lastCheckAt: l.last_check_at,
    }));

  const lots = tx
    .all<{ id: number; product_id: number; lot_number: string; expiry_date: string | null }>(
      `SELECT l.id, l.product_id, l.lot_number, l.expiry_date
         FROM lots l JOIN products p ON p.id = l.product_id
        WHERE p.is_archived = 0
          AND EXISTS (SELECT 1 FROM stock_lines sl WHERE sl.lot_id = l.id AND sl.quantity > 0)
        ORDER BY l.id`,
    )
    .map((l) => ({
      id: l.id,
      productId: l.product_id,
      lotNumber: l.lot_number,
      expiryDate: l.expiry_date,
    }));

  const stockLines = tx
    .all<{ lot_id: number; location_id: number; quantity: number }>(
      `SELECT sl.lot_id, sl.location_id, sl.quantity
         FROM stock_lines sl
         JOIN lots l ON l.id = sl.lot_id JOIN products p ON p.id = l.product_id
         JOIN locations loc ON loc.id = sl.location_id
        WHERE sl.quantity > 0 AND p.is_archived = 0 AND loc.is_archived = 0
        ORDER BY sl.lot_id, sl.location_id`,
    )
    .map((s) => ({ lotId: s.lot_id, locationId: s.location_id, quantity: s.quantity }));

  const kitItems = tx
    .all<{ location_id: number; product_id: number; target_qty: number }>(
      `SELECT k.location_id, k.product_id, k.target_qty
         FROM kit_items k
         JOIN products p ON p.id = k.product_id JOIN locations loc ON loc.id = k.location_id
        WHERE p.is_archived = 0 AND loc.is_archived = 0
        ORDER BY k.location_id, k.product_id`,
    )
    .map((k) => ({ locationId: k.location_id, productId: k.product_id, targetQty: k.target_qty }));

  return {
    schemaVersion: OFFLINE_SCHEMA_VERSION,
    instanceId: readInstanceId(tx),
    generatedAt: now.toISOString(),
    cabinetName: readSetting(tx, 'cabinetName'),
    timezone: readSetting(tx, 'timezone'),
    expiryTiers: [...readSetting(tx, 'expiryTiers')],
    kitDefaults: { defaultKitPeriodDays: readSetting(tx, 'defaultKitPeriodDays') },
    products,
    barcodes,
    locations,
    lots,
    stockLines,
    kitItems,
  };
}

/** ETag fort : empreinte du contenu hors `generatedAt` (inchangé tant que le stock ne change pas). */
export function snapshotEtag(snapshot: OfflineSnapshot): string {
  const content: Partial<OfflineSnapshot> = { ...snapshot };
  delete content.generatedAt;
  return `"${createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 32)}"`;
}
