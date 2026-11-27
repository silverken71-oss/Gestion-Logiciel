/**
 * Clé de contrôle GS1 (modulo 10, pondération 3/1 depuis la droite) et normalisation GTIN-14.
 * Fonctions pures, utilisées par le parseur et par le serveur (colonne `barcodes.normalized`).
 */

const DIGITS = /^\d+$/;

/** Calcule la clé de contrôle d'une chaîne de chiffres (sans sa clé). */
export function gs1CheckDigit(body: string): number {
  if (!DIGITS.test(body)) throw new RangeError('Chiffres attendus');
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const digit = body.charCodeAt(body.length - 1 - i) - 48;
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10;
}

/** Vrai si `code` (8, 12, 13 ou 14 chiffres) porte une clé de contrôle correcte. */
export function isValidGtin(code: string): boolean {
  if (!DIGITS.test(code) || ![8, 12, 13, 14].includes(code.length)) return false;
  return gs1CheckDigit(code.slice(0, -1)) === code.charCodeAt(code.length - 1) - 48;
}

/** GTIN-8/12/13/14 valide → GTIN-14 (zéros de tête, EF-24) ; sinon `null`. */
export function toGtin14(code: string): string | null {
  return isValidGtin(code) ? code.padStart(14, '0') : null;
}
