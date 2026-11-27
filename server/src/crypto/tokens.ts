/**
 * Jetons aléatoires et comparaisons à temps constant (§5.2, §5.3).
 * Seul le SHA-256 d'un jeton de session est stocké ; le jeton brut ne quitte que le cookie.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

/** Jeton de 256 bits encodé base64url (sessions, CSRF). */
export function randomToken(bytes = 32): string {
  if (bytes < 16) throw new Error('Jeton trop court');
  return randomBytes(bytes).toString('base64url');
}

export function sha256Hex(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Comparaison à temps constant de deux chaînes (longueurs différentes → faux, sans fuite de contenu). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Base32 RFC 4648 sans remplissage. */
export function base32Encode(data: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of data) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/** Jeton d'installation : 128 bits en base32 (26 caractères), saisissable à la main. */
export function setupToken(): string {
  return base32Encode(randomBytes(16));
}

/** Code de récupération : 125 bits, 25 caractères base32 groupés par 5 (§5.12). */
export function recoveryCode(): string {
  const chars = base32Encode(randomBytes(16)).slice(0, 25);
  return chars.match(/.{5}/g)!.join('-');
}

export function uuidV4(): string {
  return randomUUID();
}
