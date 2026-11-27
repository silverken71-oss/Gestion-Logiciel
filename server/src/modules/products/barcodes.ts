/** Préparation et enregistrement des codes-barres d'un produit (EF-13). */
import { parseBarcode } from '@gestion-stock/shared/barcode';
import type { BarcodeType } from '@gestion-stock/shared';
import type { Tx } from '../../db/tx.js';
import { AppError } from '../../errors.js';

export interface PreparedBarcode {
  type: BarcodeType;
  value: string;
  normalized: string;
}

const LENGTH_TYPE: Record<number, BarcodeType[]> = {
  8: ['EAN8'],
  12: ['UPCA'],
  13: ['EAN13', 'CIP13'],
  14: ['GTIN14'],
};

function invalid(reason: string): AppError {
  return AppError.of('INVALID_BARCODE', { reason });
}

/** Déduit/valide le type et la forme normalisée d'un code saisi. */
export function prepareBarcode(value: string, explicit?: BarcodeType): PreparedBarcode {
  if (explicit === 'INTERNAL') {
    return { type: 'INTERNAL', value, normalized: `INT:${value}` };
  }
  const parsed = parseBarcode(value);
  if (!parsed.ok) throw invalid(parsed.reason);
  const p = parsed.parsed;
  if (p.kind === 'INTERNAL') {
    if (explicit) throw invalid('BAD_CHECK_DIGIT');
    const internal = p.internalValue ?? value;
    return { type: 'INTERNAL', value: internal, normalized: `INT:${internal}` };
  }
  if (p.kind !== 'GTIN' || !p.gtin14) throw invalid('UNSUPPORTED');
  const trimmed = value.trim();
  const candidates = LENGTH_TYPE[trimmed.length];
  if (!candidates) throw invalid('UNSUPPORTED');
  let type: BarcodeType = candidates[0] as BarcodeType;
  if (explicit) {
    if (!candidates.includes(explicit)) throw invalid('UNSUPPORTED');
    type = explicit;
  } else if (trimmed.length === 13 && trimmed.startsWith('3400')) {
    type = 'CIP13';
  }
  return { type, value: trimmed, normalized: p.gtin14 };
}

/** Insère un code ; 409 `BARCODE_TAKEN` si un autre produit (ou celui-ci) le porte déjà. */
export function insertBarcode(
  tx: Tx,
  productId: number,
  b: PreparedBarcode,
  now: string,
): { id: number } {
  const existing = tx.get<{ product_id: number }>(
    'SELECT product_id FROM barcodes WHERE normalized = ?',
    [b.normalized],
  );
  if (existing) throw AppError.of('BARCODE_TAKEN', { productId: existing.product_id });
  const id = tx.run(
    'INSERT INTO barcodes (product_id, type, value, normalized, created_at) VALUES (?, ?, ?, ?, ?)',
    [productId, b.type, b.value, b.normalized, now],
  ).lastInsertRowid;
  return { id };
}
