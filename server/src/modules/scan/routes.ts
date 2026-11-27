/** POST /scan/resolve : analyse serveur d'une lecture brute et recherche produit/lot (EF-20 à EF-26). */
import { routes } from '@gestion-stock/shared';
import { parseBarcode } from '@gestion-stock/shared/barcode';
import type { ModuleRegistrar } from '../index.js';
import { AppError } from '../../errors.js';
import { registerRoute } from '../../http/register-route.js';

interface ProductRow {
  id: number;
  name: string;
  tracks_lot: number;
  expiry_required: number;
  cold_chain: number;
  narcotic: number;
  is_archived: number;
}

export const registerScanRoutes: ModuleRegistrar = (app, deps) => {
  registerRoute(app, routes.resolveScan, (c) => {
    const result = parseBarcode(c.body.raw);
    if (!result.ok) throw AppError.of('INVALID_BARCODE', { reason: result.reason });
    const p = result.parsed;
    const warnings: string[] = [...result.warnings];
    const key = p.kind === 'INTERNAL' ? `INT:${p.internalValue ?? ''}` : (p.gtin14 ?? '');

    const parsed = {
      kind: p.kind,
      ...(p.gtin14 ? { gtin14: p.gtin14 } : {}),
      ...(p.lot ? { lot: p.lot } : {}),
      ...(p.expiry ? { expiry: p.expiry } : {}),
      ...(p.serial ? { serial: p.serial } : {}),
    };

    const row = deps.read.get<ProductRow>(
      `SELECT pr.id, pr.name, pr.tracks_lot, pr.expiry_required, pr.cold_chain, pr.narcotic, pr.is_archived
       FROM barcodes b JOIN products pr ON pr.id = b.product_id WHERE b.normalized = ?`,
      [key],
    );
    if (!row) return { parsed, warnings };
    if (row.is_archived === 1) warnings.push('PRODUCT_ARCHIVED');

    const product = {
      id: row.id,
      name: row.name,
      tracksLot: row.tracks_lot === 1,
      expiryRequired: row.expiry_required === 1,
      coldChain: row.cold_chain === 1,
      narcotic: row.narcotic === 1,
      isArchived: row.is_archived === 1,
    };

    let lot: { id: number; lotNumber: string; expiryDate: string | null } | undefined;
    if (p.lot) {
      const l = deps.read.get<{ id: number; lot_number: string; expiry_date: string | null }>(
        `SELECT id, lot_number, expiry_date FROM lots
         WHERE product_id = ? AND lot_number = ? AND (? IS NULL OR expiry_date = ?)
         ORDER BY expiry_date IS NULL, expiry_date LIMIT 1`,
        [row.id, p.lot, p.expiry ?? null, p.expiry ?? null],
      );
      if (l) lot = { id: l.id, lotNumber: l.lot_number, expiryDate: l.expiry_date };
    }
    return { parsed, product, ...(lot ? { lot } : {}), warnings };
  });
};
