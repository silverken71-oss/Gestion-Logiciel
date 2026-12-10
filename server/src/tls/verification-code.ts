/**
 * Code de vérification du poste principal (RT3-03) : 16 caractères (4 groupes de 4) dérivés de
 * l'empreinte SHA-256 COMPLÈTE du certificat de la CA locale. Affiché sur le poste principal
 * (écran Système, icône de la zone de notification, journal de démarrage) et SAISI sur le poste
 * secondaire, qui le recalcule à partir de la CA reçue avant de l'épingler.
 *
 * 80 bits (SHA-256 avec séparation de domaine, base32 de Crockford) : un attaquant du réseau ne
 * peut pas fabriquer une autre CA dont le code coïncide (seconde préimage ~2^80), et il ne voit
 * pas le code, lu à l'écran du poste principal. Partagé par le serveur et l'application de bureau.
 */
import { createHash } from 'node:crypto';

/** Base32 de Crockford : sans I, L, O ni U (pas de confusion à la lecture). */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const DOMAIN = 'gestion-stock/code-de-verification/v1\0';
export const VERIFICATION_CODE_CHARS = 16;
const CODE_BYTES = 10; // 80 bits = 16 caractères base32

/** Empreinte hexadécimale (64 caractères, séparateurs ignorés) ou `null`. */
function fingerprintHex(fingerprint: string): string | null {
  const hex = fingerprint.replace(/[^0-9a-f]/gi, '').toUpperCase();
  return hex.length === 64 && /^[0-9A-F:\s]+$/i.test(fingerprint) ? hex : null;
}

/** Code `XXXX-XXXX-XXXX-XXXX` de l'empreinte SHA-256 d'une CA, ou `null` si elle est invalide. */
export function verificationCode(fingerprint: string): string | null {
  const hex = fingerprintHex(fingerprint);
  if (!hex) return null;
  const digest = createHash('sha256').update(DOMAIN).update(Buffer.from(hex, 'hex')).digest();
  let out = '';
  let value = 0;
  let bits = 0;
  for (const byte of digest.subarray(0, CODE_BYTES)) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out.match(/.{4}/g)!.join('-');
}

/**
 * Normalise une saisie : majuscules, espaces et tirets ignorés, confusions courantes corrigées
 * (O → 0, I/L → 1). Renvoie les 16 caractères, ou `null` si la saisie n'a pas la bonne forme.
 */
export function normalizeVerificationCode(input: string): string | null {
  const cleaned = input
    .toUpperCase()
    .replace(/[\s\-_.]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (cleaned.length !== VERIFICATION_CODE_CHARS) return null;
  for (const c of cleaned) if (!ALPHABET.includes(c)) return null;
  return cleaned;
}

/** La saisie correspond-elle au code de cette empreinte ? (comparaison sur la forme normalisée) */
export function matchesVerificationCode(fingerprint: string, input: string): boolean {
  const expected = verificationCode(fingerprint);
  const typed = normalizeVerificationCode(input);
  if (!expected || !typed) return false;
  const a = Buffer.from(expected.replace(/-/g, ''));
  const b = Buffer.from(typed);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}
