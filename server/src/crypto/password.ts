/**
 * Hachage des mots de passe par scrypt natif (§5.2, ADR-0003 à venir) :
 * N = 2^17, r = 8, p = 1, dkLen = 32, sel de 16 octets, maxmem 256 Mio, comparaison à temps constant.
 *
 * Format versionné : `$scrypt$v=1$ln=17,r=8,p=1$<sel base64>$<hash base64>`.
 * `verify` signale `needsRehash` si les paramètres stockés diffèrent des paramètres courants
 * (ré-hachage transparent à la connexion).
 *
 * Sémaphore anti-DoS mémoire : 2 hachages simultanés, file d'attente ≤ 20, sinon 503.
 */
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { AppError } from '../errors.js';

export interface ScryptParams {
  /** log2(N). */
  ln: number;
  r: number;
  p: number;
}

export const DEFAULT_SCRYPT_PARAMS: ScryptParams = { ln: 17, r: 8, p: 1 };
const KEY_LEN = 32;
const SALT_LEN = 16;
const MAX_MEM = 256 * 1024 * 1024;
const FORMAT =
  /^\$scrypt\$v=1\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]{16,64})\$([A-Za-z0-9+/]{32,128})$/;

function derive(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  const options: ScryptOptions = { N: 2 ** params.ln, r: params.r, p: params.p, maxmem: MAX_MEM };
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFC'), salt, KEY_LEN, options, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

function b64(buf: Buffer): string {
  return buf.toString('base64').replace(/=+$/, '');
}

function encode(params: ScryptParams, salt: Buffer, hash: Buffer): string {
  return `$scrypt$v=1$ln=${params.ln},r=${params.r},p=${params.p}$${b64(salt)}$${b64(hash)}`;
}

interface Parsed {
  params: ScryptParams;
  salt: Buffer;
  hash: Buffer;
}

export function parseHash(stored: string): Parsed | null {
  const m = FORMAT.exec(stored);
  if (!m) return null;
  const params = { ln: Number(m[1]), r: Number(m[2]), p: Number(m[3]) };
  // Bornes défensives : un hachage altéré ne doit pas provoquer un calcul démesuré.
  if (
    params.ln < 10 ||
    params.ln > 20 ||
    params.r < 1 ||
    params.r > 16 ||
    params.p < 1 ||
    params.p > 4
  )
    return null;
  const hash = Buffer.from(m[5]!, 'base64');
  if (hash.length !== KEY_LEN) return null;
  return { params, salt: Buffer.from(m[4]!, 'base64'), hash };
}

function sameParams(a: ScryptParams, b: ScryptParams): boolean {
  return a.ln === b.ln && a.r === b.r && a.p === b.p;
}

export interface VerifyResult {
  ok: boolean;
  needsRehash: boolean;
}

export interface PasswordHasherOptions {
  params?: ScryptParams;
  /** Hachages simultanés (défaut 2). */
  concurrency?: number;
  /** Taille maximale de la file d'attente (défaut 20). */
  maxQueue?: number;
}

/** Service de hachage avec sémaphore ; une instance par application. */
export class PasswordHasher {
  readonly params: ScryptParams;
  readonly #concurrency: number;
  readonly #maxQueue: number;
  #running = 0;
  readonly #queue: Array<() => void> = [];
  #dummy: Promise<string> | undefined;
  /** Nombre de dérivations effectuées (tests : temps constant / énumération). */
  derivations = 0;

  constructor(options: PasswordHasherOptions = {}) {
    this.params = options.params ?? DEFAULT_SCRYPT_PARAMS;
    this.#concurrency = options.concurrency ?? 2;
    this.#maxQueue = options.maxQueue ?? 20;
  }

  async #withSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.#running >= this.#concurrency) {
      if (this.#queue.length >= this.#maxQueue) throw AppError.of('SERVICE_BUSY');
      await new Promise<void>((resolve) => this.#queue.push(resolve));
    } else {
      this.#running++;
    }
    try {
      return await fn();
    } finally {
      const next = this.#queue.shift();
      if (next) next();
      else this.#running--;
    }
  }

  async #derive(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
    this.derivations++;
    return this.#withSlot(() => derive(password, salt, params));
  }

  async hash(password: string): Promise<string> {
    const salt = randomBytes(SALT_LEN);
    return encode(this.params, salt, await this.#derive(password, salt, this.params));
  }

  /**
   * Vérifie un mot de passe. Un hachage illisible (compte anonymisé, donnée altérée) est traité
   * comme un échec APRÈS une dérivation factice : même coût qu'un vrai contrôle.
   */
  async verify(password: string, stored: string): Promise<VerifyResult> {
    const parsed = parseHash(stored);
    if (!parsed) {
      await this.verifyDummy(password);
      return { ok: false, needsRehash: false };
    }
    const actual = await this.#derive(password, parsed.salt, parsed.params);
    const ok = actual.length === parsed.hash.length && timingSafeEqual(actual, parsed.hash);
    return { ok, needsRehash: ok && !sameParams(parsed.params, this.params) };
  }

  /** Dérivation factice aux paramètres courants (identifiant inconnu : temps constant). */
  async verifyDummy(password: string): Promise<void> {
    this.#dummy ??= this.hash(randomBytes(16).toString('hex'));
    const parsed = parseHash(await this.#dummy)!;
    await this.#derive(password, parsed.salt, parsed.params);
  }
}

/** Hachage inutilisable (aucun mot de passe ne lui correspond) : comptes anonymisés. */
export const UNUSABLE_PASSWORD_HASH = '!disabled';
