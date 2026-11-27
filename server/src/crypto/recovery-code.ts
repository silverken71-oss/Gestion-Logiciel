/**
 * Code de récupération et paire de clés de sauvegarde (§5.12).
 *
 * - Une paire X25519 est créée à l'installation ; la clé publique sert à chiffrer chaque
 *   sauvegarde (aucun secret n'est nécessaire pour sauvegarder) ;
 * - la clé privée est chiffrée (AES-256-GCM) par une clé dérivée par scrypt d'un code de 25
 *   caractères base32 (125 bits) affiché une seule fois et imprimé sur la « fiche de secours » ;
 * - le serveur ne conserve que la clé publique et la clé privée ENVELOPPÉE.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  scrypt,
  type KeyObject,
} from 'node:crypto';
import { promisify } from 'node:util';
import { open, seal } from './aead.js';
import { recoveryCode as randomRecoveryCode } from './tokens.js';

const scryptAsync = promisify(scrypt) as (
  password: Buffer,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/** Coût scrypt de production (N = 2^17, r = 8, p = 1, comme les mots de passe, ADR 0003). */
export const WRAP_COST_LOG2 = 17;
const WRAP_R = 8;
const WRAP_P = 1;
/** Bornes acceptées à la lecture d'un en-tête non fiable (anti-déni de service mémoire). */
const MIN_LOG2 = 10;
const MAX_LOG2 = 18;
const WRAP_AAD = 'gestion-stock/gsbak/wrapped-private-key/v1';

export class RecoveryCodeError extends Error {
  constructor() {
    super('Code de récupération incorrect ou clé enveloppée altérée');
    this.name = 'RecoveryCodeError';
  }
}

/** Clé privée enveloppée : JSON sérialisable, intégrée à chaque en-tête `.gsbak` et à la table `secrets`. */
export interface WrappedPrivateKey {
  v: 1;
  kdf: 'scrypt';
  /** log2(N) */
  n: number;
  r: number;
  p: number;
  salt: string;
  nonce: string;
  ct: string;
  tag: string;
}

export interface RecoveryMaterial {
  /** À afficher une seule fois (`XXXXX-XXXXX-XXXXX-XXXXX-XXXXX`). Jamais journalisé ni stocké. */
  recoveryCode: string;
  /** Clé publique X25519 brute (32 octets) en base64url : réglage `backup.publicKey`. */
  publicKey: string;
  wrappedPrivateKey: WrappedPrivateKey;
  fingerprint: string;
}

export interface RecoveryOptions {
  /** log2(N) de scrypt ; ne descendre sous 17 que dans les tests. */
  costLog2?: number;
}

/** Normalise une saisie : majuscules, séparateurs retirés. Renvoie les 25 caractères ou `null`. */
export function normalizeRecoveryCode(input: string): string | null {
  const compact = input.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z2-7]{25}$/.test(compact) ? compact : null;
}

export function formatRecoveryCode(compact: string): string {
  return compact.match(/.{5}/g)!.join('-');
}

/** Empreinte courte d'une clé publique : identifie la fiche de secours correspondant à un fichier. */
export function publicKeyFingerprint(publicKeyB64: string): string {
  const digest = createHash('sha256').update(Buffer.from(publicKeyB64, 'base64url')).digest('hex');
  return digest.slice(0, 16).toUpperCase().match(/.{4}/g)!.join('-');
}

/** Paire de clés X25519 brute (32 + 32 octets). */
export function generateBackupKeyPair(): { publicKey: Buffer; privateKey: Buffer } {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return {
    publicKey: Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url'),
    privateKey: Buffer.from(privateKey.export({ format: 'jwk' }).d!, 'base64url'),
  };
}

/** `KeyObject` à partir d'une clé publique brute de 32 octets. */
export function x25519PublicKey(raw: Uint8Array): KeyObject {
  if (raw.length !== 32) throw new Error('Clé publique X25519 : 32 octets attendus');
  return createPublicKey({
    key: { kty: 'OKP', crv: 'X25519', x: Buffer.from(raw).toString('base64url') },
    format: 'jwk',
  });
}

/** `KeyObject` à partir d'une clé privée brute de 32 octets (enveloppe PKCS#8 fixe). */
export function x25519PrivateKey(raw: Uint8Array): KeyObject {
  if (raw.length !== 32) throw new Error('Clé privée X25519 : 32 octets attendus');
  const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), raw]);
  return createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
}

async function deriveWrapKey(
  code: string,
  salt: Buffer,
  w: Pick<WrappedPrivateKey, 'n' | 'r' | 'p'>,
): Promise<Buffer> {
  return scryptAsync(Buffer.from(code, 'utf8'), salt, 32, {
    N: 2 ** w.n,
    r: w.r,
    p: w.p,
    maxmem: 256 * 2 ** w.n * w.r + 8 * 1024 * 1024,
  });
}

/** Enveloppe une clé privée sous un code de récupération (25 caractères, sans tirets). */
export async function wrapPrivateKey(
  privateKey: Uint8Array,
  compactCode: string,
  options: RecoveryOptions = {},
): Promise<WrappedPrivateKey> {
  const n = options.costLog2 ?? WRAP_COST_LOG2;
  const salt = randomBytes(16);
  const key = await deriveWrapKey(compactCode, salt, { n, r: WRAP_R, p: WRAP_P });
  const sealed = seal(key, privateKey, WRAP_AAD);
  return {
    v: 1,
    kdf: 'scrypt',
    n,
    r: WRAP_R,
    p: WRAP_P,
    salt: salt.toString('base64url'),
    nonce: sealed.nonce.toString('base64url'),
    ct: sealed.ciphertext.toString('base64url'),
    tag: sealed.tag.toString('base64url'),
  };
}

/** Valide la forme d'une clé enveloppée issue d'un fichier non fiable. */
export function parseWrappedPrivateKey(value: unknown): WrappedPrivateKey {
  const w = value as Partial<WrappedPrivateKey> | null;
  const b64 = (v: unknown, len: number): boolean =>
    typeof v === 'string' &&
    /^[A-Za-z0-9_-]+$/.test(v) &&
    Buffer.from(v, 'base64url').length === len;
  if (
    !w ||
    typeof w !== 'object' ||
    w.v !== 1 ||
    w.kdf !== 'scrypt' ||
    !Number.isInteger(w.n) ||
    w.n! < MIN_LOG2 ||
    w.n! > MAX_LOG2 ||
    w.r !== WRAP_R ||
    w.p !== WRAP_P ||
    !b64(w.salt, 16) ||
    !b64(w.nonce, 12) ||
    !b64(w.ct, 32) ||
    !b64(w.tag, 16)
  ) {
    throw new RecoveryCodeError();
  }
  return w as WrappedPrivateKey;
}

/** Déchiffre la clé privée ; `RecoveryCodeError` si le code est faux ou la clé altérée. */
export async function unwrapPrivateKey(wrapped: WrappedPrivateKey, code: string): Promise<Buffer> {
  const compact = normalizeRecoveryCode(code);
  if (!compact) throw new RecoveryCodeError();
  const w = parseWrappedPrivateKey(wrapped);
  const key = await deriveWrapKey(compact, Buffer.from(w.salt, 'base64url'), w);
  try {
    return open(
      key,
      {
        nonce: Buffer.from(w.nonce, 'base64url'),
        ciphertext: Buffer.from(w.ct, 'base64url'),
        tag: Buffer.from(w.tag, 'base64url'),
      },
      WRAP_AAD,
    );
  } catch {
    throw new RecoveryCodeError();
  }
}

/** Génère code + paire de clés + clé privée enveloppée (installation ou rotation). */
export async function createRecoveryMaterial(
  options: RecoveryOptions = {},
): Promise<RecoveryMaterial> {
  const recoveryCode = randomRecoveryCode();
  const compact = recoveryCode.replace(/-/g, '');
  const pair = generateBackupKeyPair();
  const wrappedPrivateKey = await wrapPrivateKey(pair.privateKey, compact, options);
  const publicKey = pair.publicKey.toString('base64url');
  pair.privateKey.fill(0);
  return {
    recoveryCode,
    publicKey,
    wrappedPrivateKey,
    fingerprint: publicKeyFingerprint(publicKey),
  };
}
