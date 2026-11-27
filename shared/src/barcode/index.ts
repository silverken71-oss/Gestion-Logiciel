/**
 * Interface FIGÉE du parseur de codes-barres (contrat WP0 → WP2/WP5, §7 « Parseur shared/barcode »).
 *
 * Implémentation minimale livrée par WP0 : codes GTIN purement numériques (EAN-8, UPC-A,
 * EAN-13/CIP13, GTIN-14) avec vérification de clé, préfixes de symbologie retirés, et codes
 * internes. Le décodage GS1 complet (AI 01/17/10/21, FNC1, forme lisible, ambiguïtés) est
 * livré par WP5 SANS changer ces types ni la signature de `parseBarcode`.
 */
import { toGtin14 } from './gtin.js';

export { gs1CheckDigit, isValidGtin, toGtin14 } from './gtin.js';

/** Avertissements non bloquants (confirmation visuelle obligatoire côté UI). */
export type BarcodeWarning = 'AMBIGUOUS_GS1' | 'UNKNOWN_AI_IGNORED';

/** Motifs d'échec (traduits en 422 `INVALID_BARCODE` par l'API, EF-25). */
export type BarcodeErrorReason =
  | 'EMPTY'
  | 'TOO_LONG'
  | 'INVALID_CHARACTERS'
  | 'BAD_CHECK_DIGIT'
  | 'INVALID_DATE'
  | 'MALFORMED_GS1'
  | 'UNSUPPORTED';

export interface ParsedBarcode {
  /** `GTIN` : code linéaire seul ; `GS1` : chaîne à AI (DataMatrix, GS1-128) ; `INTERNAL` : autre. */
  kind: 'GTIN' | 'GS1' | 'INTERNAL';
  /** GTIN normalisé sur 14 chiffres (clé vérifiée). */
  gtin14?: string;
  /** AI 10 (≤ 20 caractères). */
  lot?: string;
  /** AI 17 converti en `YYYY-MM-DD` (JJ=00 → dernier jour du mois). */
  expiry?: string;
  /** AI 21 : conservé, jamais affiché. */
  serial?: string;
  /** Valeur à enregistrer telle quelle pour un code interne. */
  internalValue?: string;
}

export type ParseBarcodeResult =
  | { ok: true; parsed: ParsedBarcode; warnings: BarcodeWarning[] }
  | { ok: false; error: 'INVALID_BARCODE'; reason: BarcodeErrorReason };

export const RAW_BARCODE_MAX = 256;

/** Préfixes d'identifiant de symbologie ISO/IEC 15424 retirés en tête. */
const SYMBOLOGY_PREFIX = /^\][A-Za-z][0-9A-Za-z]/;
const GS = '\x1D';

function fail(reason: BarcodeErrorReason): ParseBarcodeResult {
  return { ok: false, error: 'INVALID_BARCODE', reason };
}

/**
 * Analyse une lecture brute (douchette ou caméra). Fonction pure, ne lève jamais d'exception.
 */
export function parseBarcode(raw: string): ParseBarcodeResult {
  if (raw.length > RAW_BARCODE_MAX) return fail('TOO_LONG');
  let s = raw.trim().replace(SYMBOLOGY_PREFIX, '');
  if (s.startsWith(GS)) s = s.slice(1);
  if (s.length === 0) return fail('EMPTY');
  // Seuls l'ASCII imprimable et le séparateur GS sont admis.
  // eslint-disable-next-line no-control-regex -- le séparateur GS (\x1D) est volontairement admis
  if (!/^[\x1D\x20-\x7E]+$/.test(s)) return fail('INVALID_CHARACTERS');

  if (/^\d+$/.test(s) && [8, 12, 13, 14].includes(s.length)) {
    const gtin14 = toGtin14(s);
    if (!gtin14) return fail('BAD_CHECK_DIGIT');
    return { ok: true, parsed: { kind: 'GTIN', gtin14 }, warnings: [] };
  }

  // Chaînes GS1 à AI (DataMatrix, forme lisible) : décodage livré par WP5.
  if (s.includes(GS) || s.startsWith('(01)') || /^01\d{14}/.test(s)) return fail('UNSUPPORTED');

  if (s.includes(GS)) return fail('INVALID_CHARACTERS');
  if (s.length > 64) return fail('TOO_LONG');
  return { ok: true, parsed: { kind: 'INTERNAL', internalValue: s }, warnings: [] };
}
