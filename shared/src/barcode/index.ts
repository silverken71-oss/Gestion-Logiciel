/**
 * Interface FIGÉE du parseur de codes-barres (contrat WP0 → WP2/WP5, §7 « Parseur shared/barcode »).
 *
 * Implémentation complète (WP5) : GTIN-8/12/13/14 à clé vérifiée, chaînes GS1 (AI 01/10/17/21,
 * FNC1/GS, forme lisible), préfixes de symbologie, clavier AZERTY mal mappé, codes internes.
 * Types et signature de `parseBarcode` inchangés depuis WP0.
 */
import { toGtin14 } from './gtin.js';
import { parseGs1 } from './gs1.js';
import { fixAzertyDigits, hasAzertyDigits, stripTerminators, GS } from './normalize.js';

export { gs1CheckDigit, isValidGtin, toGtin14 } from './gtin.js';
export { gs1DateToIso, resolveYear } from './gs1.js';
export { fixAzertyDigits, hasAzertyDigits, stripTerminators } from './normalize.js';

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

/** Préfixes d'identifiant de symbologie ISO/IEC 15424 retirés en tête (`]d2`, `]C1`, `]Q3`, `]E0`…). */
const SYMBOLOGY_PREFIX = /^\][A-Za-z][0-9A-Za-z]/;
/** Symbologies dont le contenu est une chaîne GS1 à AI (DataMatrix, GS1-128, QR, DataBar). */
const GS1_SYMBOLOGIES = new Set([']d2', ']C1', ']Q3', ']e0', ']e1', ']e2']);

function fail(reason: BarcodeErrorReason): ParseBarcodeResult {
  return { ok: false, error: 'INVALID_BARCODE', reason };
}

/** ASCII imprimable, GS, et lettres accentuées d'une saisie AZERTY mal mappée (é è ç à). */
// eslint-disable-next-line no-control-regex -- le séparateur GS (\x1D) est volontairement admis
const INPUT_OK = /^[\x1D\x20-\x7Eàèéç]+$/u;

function linear(s: string): ParseBarcodeResult {
  const gtin14 = toGtin14(s);
  if (!gtin14) return fail('BAD_CHECK_DIGIT');
  return { ok: true, parsed: { kind: 'GTIN', gtin14 }, warnings: [] };
}

function parseNormalized(s: string, gs1Hint: boolean, refYear: number): ParseBarcodeResult {
  // eslint-disable-next-line no-control-regex -- le séparateur GS (\x1D) est volontairement admis
  if (!/^[\x1D\x20-\x7E]+$/.test(s)) return fail('INVALID_CHARACTERS');
  const numeric = /^\d+$/.test(s);
  const gs1Like =
    s.includes(GS) ||
    s.startsWith('(01)') ||
    (numeric ? s.length > 14 && s.startsWith('01') : /^01\d{14}/.test(s));
  if (gs1Hint || gs1Like) {
    const r = parseGs1(s, refYear);
    return r.ok ? r : fail(r.reason);
  }
  if (numeric && [8, 12, 13, 14].includes(s.length)) return linear(s);
  if (s.length > 64) return fail('TOO_LONG');
  return { ok: true, parsed: { kind: 'INTERNAL', internalValue: s }, warnings: [] };
}

/** Chaîne de chiffres et symboles AZERTY uniquement, ou GS1 débutant par `à&` (AI 01). */
function looksLikeMisKeyedDigits(s: string): boolean {
  return /^[0-9&é"'(\-è_çà]+$/.test(s) || s.startsWith('à&');
}

/** Comme `parseBarcode`, avec une année de référence explicite (siècle de l'AI 17 ; tests). */
export function parseBarcodeAt(raw: string, refYear: number): ParseBarcodeResult {
  if (raw.length > RAW_BARCODE_MAX) return fail('TOO_LONG');
  let s = stripTerminators(raw);
  let gs1Hint = false;
  const prefix = SYMBOLOGY_PREFIX.exec(s)?.[0];
  if (prefix) {
    gs1Hint = GS1_SYMBOLOGIES.has(prefix);
    s = s.slice(prefix.length);
  }
  while (s.startsWith(GS)) s = s.slice(1);
  if (s.length === 0) return fail('EMPTY');
  if (!INPUT_OK.test(s)) return fail('INVALID_CHARACTERS');

  // Saisie AZERTY non décalée : réinterprétée seulement si elle ne peut être qu'un code
  // numérique mal saisi ; sinon (ou si le résultat est un code interne) on garde la saisie.
  if (hasAzertyDigits(s) && looksLikeMisKeyedDigits(s)) {
    const alt = parseNormalized(fixAzertyDigits(s), gs1Hint, refYear);
    if (alt.ok && alt.parsed.kind !== 'INTERNAL') return alt;
  }
  return parseNormalized(s, gs1Hint, refYear);
}

/**
 * Analyse une lecture brute (douchette ou caméra). Fonction pure, ne lève jamais d'exception.
 */
export function parseBarcode(raw: string): ParseBarcodeResult {
  return parseBarcodeAt(raw, new Date().getUTCFullYear());
}
