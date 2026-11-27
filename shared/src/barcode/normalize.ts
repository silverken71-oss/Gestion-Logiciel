/**
 * Normalisation des saisies de douchette (keyboard wedge), avant analyse.
 * Fonctions pures.
 */

/** Séparateur de groupe GS1 (FNC1 en milieu de chaîne). */
export const GS = '\x1D';

/**
 * Clavier AZERTY mal mappé : la douchette émet des touches « QWERTY » ; sans Maj, la rangée des
 * chiffres d'un clavier AZERTY donne `& é " ' ( - è _ ç à` à la place de `1 2 3 4 5 6 7 8 9 0`.
 */
const AZERTY_DIGITS: Readonly<Record<string, string>> = {
  '&': '1',
  é: '2',
  '"': '3',
  "'": '4',
  '(': '5',
  '-': '6',
  è: '7',
  _: '8',
  ç: '9',
  à: '0',
};

const AZERTY_SYMBOL = /[&é"'(\-è_çà]/;

/** Vrai si la chaîne contient au moins un caractère typique d'une saisie AZERTY non décalée. */
export function hasAzertyDigits(s: string): boolean {
  return AZERTY_SYMBOL.test(s);
}

/** Remplace `&é"'(-è_çà` par `1234567890` (sans autre transformation). */
export function fixAzertyDigits(s: string): string {
  let out = '';
  for (const ch of s) out += AZERTY_DIGITS[ch] ?? ch;
  return out;
}

/**
 * Retire les terminateurs de ligne/tabulation émis par la douchette et les espaces de bord.
 * Le séparateur GS (\x1D) est conservé.
 */
export function stripTerminators(raw: string): string {
  return raw.replace(/[\r\n\t]+/g, ' ').trim();
}
