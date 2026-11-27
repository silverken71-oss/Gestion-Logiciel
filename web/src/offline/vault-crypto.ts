/**
 * Chiffrement du cache hors ligne (RT2-01), WebCrypto uniquement :
 * PBKDF2-SHA256 (≥ 600 000 itérations, sel aléatoire de 16 octets par utilisateur et par poste)
 * → clé AES-GCM 256 bits NON extractible, gardée en mémoire uniquement (jamais stockée).
 * Le mot de passe n'est utilisé que le temps de la dérivation. Vérifier le mot de passe hors ligne
 * = réussir le déchiffrement authentifié AES-GCM (aucun hash séparé n'est conservé).
 */

export const PBKDF2_ITERATIONS = 600_000;
export const SALT_BYTES = 16;
export const IV_BYTES = 12;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function subtleCrypto(): SubtleCrypto {
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto indisponible (contexte non sécurisé ?)');
  return subtle;
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

/** Copie dans un `ArrayBuffer` neuf (évite les vues partagées ou d'un autre royaume JS). */
function bytes(view: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy;
}

/** Dérive la clé AES-GCM (non extractible) d'un mot de passe. */
export async function deriveKey(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const subtle = subtleCrypto();
  const base = await subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bytes(salt), iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export interface Sealed {
  iv: Uint8Array;
  ciphertext: Uint8Array;
}

/** Chiffre une valeur JSON ; `aad` lie le chiffré à ses métadonnées en clair. */
export async function sealJson(
  key: CryptoKey,
  value: unknown,
  aad: string,
): Promise<{ iv: Uint8Array<ArrayBuffer>; ciphertext: Uint8Array<ArrayBuffer> }> {
  const iv = randomBytes(IV_BYTES);
  const ciphertext = await subtleCrypto().encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(aad) },
    key,
    encoder.encode(JSON.stringify(value)),
  );
  return { iv, ciphertext: new Uint8Array(ciphertext) };
}

/** Déchiffre ; rejette si la clé (donc le mot de passe), le chiffré ou `aad` ne correspondent pas. */
export async function openJson(key: CryptoKey, sealed: Sealed, aad: string): Promise<unknown> {
  const plain = await subtleCrypto().decrypt(
    { name: 'AES-GCM', iv: bytes(sealed.iv), additionalData: encoder.encode(aad) },
    key,
    bytes(sealed.ciphertext),
  );
  return JSON.parse(decoder.decode(plain)) as unknown;
}
