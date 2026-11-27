/**
 * Décodage GS1 (DataMatrix, GS1-128, QR GS1) : chaîne à identifiants d'application (AI),
 * séparateur FNC1/GS (\x1D) ou forme lisible `(01)…(17)…(10)…`. Fonctions pures.
 */
import { toGtin14 } from './gtin.js';
import { GS } from './normalize.js';
import type { BarcodeErrorReason, BarcodeWarning, ParsedBarcode } from './index.js';

interface AiSpec {
  /** Longueur fixe, ou longueur maximale si `variable`. */
  len: number;
  variable: boolean;
}

const fixed = (len: number): AiSpec => ({ len, variable: false });
const variable = (len: number): AiSpec => ({ len, variable: true });

/** AI connus (longueur de données). Les AI non exploités sont lus puis ignorés. */
const AI_TABLE: Readonly<Record<string, AiSpec>> = {
  '00': fixed(18),
  '01': fixed(14),
  '02': fixed(14),
  '10': variable(20),
  '11': fixed(6),
  '12': fixed(6),
  '13': fixed(6),
  '15': fixed(6),
  '16': fixed(6),
  '17': fixed(6),
  '20': fixed(2),
  '21': variable(20),
  '22': variable(20),
  '30': variable(8),
  '37': variable(8),
  '240': variable(30),
  '241': variable(30),
  '242': variable(6),
  '250': variable(30),
  '251': variable(30),
  '253': variable(30),
  '254': variable(20),
  '400': variable(30),
  '401': variable(30),
  '420': variable(20),
  '421': variable(12),
  '710': variable(20),
  '711': variable(20),
  '712': variable(20),
  '713': variable(20),
  '714': variable(20),
  '90': variable(30),
  '91': variable(90),
  '92': variable(90),
  '93': variable(90),
  '94': variable(90),
  '95': variable(90),
  '96': variable(90),
  '97': variable(90),
  '98': variable(90),
  '99': variable(90),
};

/** AI 310x à 369x (mesures) : 4 chiffres d'AI, 6 chiffres de données. */
const MEASURE_AI = /^3[1-6]\d\d/;

/** Jeu de caractères GS1 « 82 » (sans espace). */
const CSET82 = /^[!"%&'()*+,\-./0-9:;<=>?A-Z_a-z]+$/;

function lookup(ai: string): AiSpec | undefined {
  if (MEASURE_AI.test(ai) && ai.length === 4) return fixed(6);
  return AI_TABLE[ai];
}

function specFor(s: string, pos: number): { ai: string; spec: AiSpec } | null {
  for (const n of [2, 3, 4]) {
    const ai = s.slice(pos, pos + n);
    if (ai.length < n || !/^\d+$/.test(ai)) return null;
    const spec = lookup(ai);
    if (spec) return { ai, spec };
  }
  return null;
}

/** Dernier jour du mois (mois 1-12). */
function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Siècle des années à 2 chiffres selon la règle GS1 : l'année est comprise entre
 * (année de référence − 49) et (année de référence + 50).
 */
export function resolveYear(yy: number, refYear: number): number {
  let year = Math.floor(refYear / 100) * 100 + yy;
  if (year > refYear + 50) year -= 100;
  else if (year < refYear - 49) year += 100;
  return year;
}

/** AAMMJJ → `YYYY-MM-DD` (JJ=00 → dernier jour du mois) ; `null` si invalide. */
export function gs1DateToIso(aammjj: string, refYear: number): string | null {
  if (!/^\d{6}$/.test(aammjj)) return null;
  const year = resolveYear(Number(aammjj.slice(0, 2)), refYear);
  const month = Number(aammjj.slice(2, 4));
  let day = Number(aammjj.slice(4, 6));
  if (month < 1 || month > 12) return null;
  const last = daysInMonth(year, month);
  if (day === 0) day = last;
  if (day > last) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export type Gs1Result =
  | { ok: true; parsed: ParsedBarcode; warnings: BarcodeWarning[] }
  | { ok: false; reason: BarcodeErrorReason };

const bad = (reason: BarcodeErrorReason): Gs1Result => ({ ok: false, reason });

/** Segments `[ai, valeur]` extraits de la chaîne. */
type Segment = [string, string];

type Segmented =
  | { ok: true; segments: Segment[]; warnings: BarcodeWarning[] }
  | { ok: false; reason: BarcodeErrorReason };

function segmentReadable(s: string): Segmented {
  const segments: Segment[] = [];
  const re = /\((\d{2,4})\)([^()]*)/y;
  let pos = 0;
  while (pos < s.length) {
    re.lastIndex = pos;
    const m = re.exec(s);
    if (!m) return { ok: false, reason: 'MALFORMED_GS1' };
    segments.push([m[1] ?? '', m[2] ?? '']);
    pos = re.lastIndex;
  }
  if (segments.length === 0) return { ok: false, reason: 'MALFORMED_GS1' };
  return { ok: true, segments, warnings: [] };
}

/**
 * Sans aucun GS, un champ variable lu « jusqu'à la fin » peut avoir avalé un AI suivant.
 * Heuristique : la valeur se termine par un AI de date valide (11/13/15/16/17 + AAMMJJ).
 */
function looksLikeSwallowedFixedAi(ai: string, value: string): boolean {
  if (ai !== '10' && ai !== '21') return false;
  return value.length >= 8 && /1[1-7]\d{2}(?:0[1-9]|1[0-2])\d{2}$/.test(value);
}

function segmentRaw(s: string): Segmented {
  const segments: Segment[] = [];
  const warnings: BarcodeWarning[] = [];
  const hasGs = s.includes(GS);
  let pos = 0;
  while (pos < s.length) {
    if (s[pos] === GS) {
      pos++;
      continue;
    }
    const found = specFor(s, pos);
    if (!found) {
      // AI inconnu : impossible de connaître sa longueur. On garde ce qui précède.
      if (segments.length === 0) return { ok: false, reason: 'MALFORMED_GS1' };
      warnings.push('UNKNOWN_AI_IGNORED');
      break;
    }
    const { ai, spec } = found;
    pos += ai.length;
    if (!spec.variable) {
      const value = s.slice(pos, pos + spec.len);
      if (value.length < spec.len || value.includes(GS)) {
        return { ok: false, reason: 'MALFORMED_GS1' };
      }
      segments.push([ai, value]);
      pos += spec.len;
      continue;
    }
    const gsAt = s.indexOf(GS, pos);
    const end = gsAt === -1 ? s.length : gsAt;
    if (end - pos > spec.len) {
      // Champ trop long : séparateur probablement perdu (douchette). On coupe à la longueur max
      // et on poursuit l'analyse ; confirmation visuelle obligatoire.
      segments.push([ai, s.slice(pos, pos + spec.len)]);
      pos += spec.len;
      warnings.push('AMBIGUOUS_GS1');
      continue;
    }
    const value = s.slice(pos, end);
    segments.push([ai, value]);
    if (gsAt === -1 && !hasGs && looksLikeSwallowedFixedAi(ai, value)) {
      warnings.push('AMBIGUOUS_GS1');
    }
    pos = end;
  }
  return { ok: true, segments, warnings };
}

/**
 * Analyse une chaîne GS1 (symbologie et espaces déjà retirés). `refYear` sert au siècle de
 * l'AI 17. Exige un AI 01 à clé valide.
 */
export function parseGs1(s: string, refYear: number): Gs1Result {
  const seg = s.startsWith('(') ? segmentReadable(s) : segmentRaw(s);
  if (!seg.ok) return bad(seg.reason);
  const warnings: BarcodeWarning[] = [...seg.warnings];

  const parsed: ParsedBarcode = { kind: 'GS1' };
  const seen = new Set<string>();
  for (const [ai, value] of seg.segments) {
    const spec = lookup(ai);
    if (!spec) {
      warnings.push('UNKNOWN_AI_IGNORED');
      continue;
    }
    if (
      value.length === 0 ||
      value.length > spec.len ||
      (!spec.variable && value.length !== spec.len)
    ) {
      return bad('MALFORMED_GS1');
    }
    if (seen.has(ai)) return bad('MALFORMED_GS1');
    seen.add(ai);
    switch (ai) {
      case '01': {
        const gtin14 = toGtin14(value);
        if (!gtin14) return bad(/^\d{14}$/.test(value) ? 'BAD_CHECK_DIGIT' : 'MALFORMED_GS1');
        parsed.gtin14 = gtin14;
        break;
      }
      case '17': {
        const iso = gs1DateToIso(value, refYear);
        if (!iso) return bad('INVALID_DATE');
        parsed.expiry = iso;
        break;
      }
      case '10':
        if (!CSET82.test(value)) return bad('MALFORMED_GS1');
        parsed.lot = value;
        break;
      case '21':
        if (!CSET82.test(value)) return bad('MALFORMED_GS1');
        parsed.serial = value;
        break;
      default:
        // Reconnu mais non exploité (11, 30, 91…) : ignoré sans avertissement.
        break;
    }
  }
  if (!parsed.gtin14) return bad('UNSUPPORTED');
  return { ok: true, parsed, warnings: [...new Set(warnings)] };
}
