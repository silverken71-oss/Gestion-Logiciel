/**
 * Assainissement des cellules exportées (§5.6) : injection de formules (CSV/xlsx) et caractères
 * interdits en XML. Toutes les valeurs texte issues de la base ou de l'utilisateur passent ici.
 */

/** Débuts de cellule interprétés comme une formule par Excel/LibreOffice/Sheets (y compris pleine chasse). */
const FORMULA_START = /^[=+\-@\t\r\uFF1D\uFF0B\uFF0D\uFF20]/u;
/** Espaces et contrôles ignorés par certains tableurs avant d'évaluer la cellule. */
// eslint-disable-next-line no-control-regex -- contrôles volontairement ciblés
const LEADING_NOISE = /^[\s\u0000-\u001F\u007F-\u009F\u00A0\u200B-\u200F\u2028\u2029\uFEFF]*/u;

/** Caractères interdits en XML 1.0 (NUL, contrôles hors \t \n \r, substituts isolés, U+FFFE/FFFF). */
const XML_FORBIDDEN =
  // eslint-disable-next-line no-control-regex -- caractères interdits volontairement ciblés
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Longueur maximale d'une cellule texte (limite xlsx : 32 767). */
export const MAX_CELL_CHARS = 32_000;

/** Retire les caractères invalides en XML et borne la longueur. */
export function cleanText(value: string): string {
  const cleaned = value.normalize('NFC').replace(XML_FORBIDDEN, '');
  return cleaned.length > MAX_CELL_CHARS ? cleaned.slice(0, MAX_CELL_CHARS) : cleaned;
}

/**
 * Neutralise l'injection de formules : une cellule texte dont le premier caractère significatif
 * est `= + - @ TAB CR` (ou variante pleine chasse) est préfixée par une apostrophe.
 * Les nombres ne passent pas par ici (émis comme nombres).
 */
export function sanitizeCell(value: string): string {
  const text = cleanText(value);
  if (text === '') return text;
  if (FORMULA_START.test(text)) return `'${text}`;
  const rest = text.slice(LEADING_NOISE.exec(text)?.[0].length ?? 0);
  if (rest !== text && FORMULA_START.test(rest)) return `'${text}`;
  return text;
}

/** Échappement XML pour le contenu d'un élément ou d'un attribut. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
