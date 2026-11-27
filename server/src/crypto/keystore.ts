/**
 * Clé maîtresse et sous-clés (§5.10).
 * `data/keys/master.key` : 32 octets aléatoires créés au 1er démarrage, droits 0600 (POSIX) ;
 * sous Windows, les ACL du dossier sont posées par l'installateur (compte de service + Administrateurs).
 * Sous-clés dérivées par HKDF-SHA256, une par usage : jamais la clé maîtresse directement.
 *
 * Limite assumée : protège la base ou une sauvegarde copiée seule, pas un attaquant ayant le
 * contrôle du compte système du serveur.
 */
import { hkdfSync, randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';

export const MASTER_KEY_BYTES = 32;
/** Usages des sous-clés (le libellé HKDF `info` est figé : le changer rend les données illisibles). */
export const KEY_PURPOSES = [
  'smtp',
  'audit-hmac',
  'tls-ca',
  'tls-server',
  'backup-wrap',
  'mfa',
] as const;
export type KeyPurpose = (typeof KEY_PURPOSES)[number];

const HKDF_SALT = Buffer.from('gestion-stock/keystore/v1', 'utf8');
const IS_POSIX = process.platform !== 'win32';

export class Keystore {
  /** Version de la clé maîtresse (colonne `secrets.key_id`, rotation future). */
  readonly keyId: string;
  #master: Buffer;
  readonly #cache = new Map<KeyPurpose, Buffer>();

  constructor(master: Uint8Array, keyId = 'k1') {
    if (master.length !== MASTER_KEY_BYTES) throw new Error('Clé maîtresse : 32 octets attendus');
    this.#master = Buffer.from(master);
    this.keyId = keyId;
  }

  /** Sous-clé de 32 octets dédiée à un usage. */
  subkey(purpose: KeyPurpose): Buffer {
    let key = this.#cache.get(purpose);
    if (!key) {
      key = Buffer.from(
        hkdfSync('sha256', this.#master, HKDF_SALT, `gestion-stock:${purpose}`, 32),
      );
      this.#cache.set(purpose, key);
    }
    return key;
  }

  /**
   * Remplace la clé maîtresse en mémoire (restauration d'une sauvegarde issue d'un autre poste,
   * §5.12). Le fichier `master.key` est écrit par l'appelant ; les sous-clés sont redérivées.
   */
  replaceMaster(master: Uint8Array): void {
    if (master.length !== MASTER_KEY_BYTES) throw new Error('Clé maîtresse : 32 octets attendus');
    this.#master = Buffer.from(master);
    this.#cache.clear();
  }

  /** Copie de la clé maîtresse brute (uniquement pour l'inclure dans une sauvegarde chiffrée). */
  exportMasterKey(): Buffer {
    return Buffer.from(this.#master);
  }

  /** Keystore éphémère (tests). */
  static random(): Keystore {
    return new Keystore(randomBytes(MASTER_KEY_BYTES));
  }
}

export interface LoadKeystoreResult {
  keystore: Keystore;
  created: boolean;
  /** Droits trop ouverts corrigés (POSIX) : à journaliser. */
  permissionsFixed: boolean;
}

/** Charge `<dataDir>/keys/master.key`, ou la crée de façon atomique (O_EXCL) si absente. */
export function loadOrCreateKeystore(dataDir: string): LoadKeystoreResult {
  const dir = join(dataDir, 'keys');
  const file = join(dir, 'master.key');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (IS_POSIX) chmodSync(dir, 0o700);

  let created = false;
  try {
    const fd = openSync(file, 'wx', 0o600);
    try {
      writeSync(fd, randomBytes(MASTER_KEY_BYTES));
    } finally {
      closeSync(fd);
    }
    created = true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }

  let permissionsFixed = false;
  const fd = openSync(file, 'r');
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error('master.key n’est pas un fichier');
    if (IS_POSIX && (st.mode & 0o077) !== 0) {
      chmodSync(file, 0o600);
      permissionsFixed = true;
    }
  } finally {
    closeSync(fd);
  }
  const master = readFileSync(file);
  if (master.length !== MASTER_KEY_BYTES) {
    throw new Error('master.key corrompue (taille inattendue) : restaurez une sauvegarde');
  }
  return { keystore: new Keystore(master), created, permissionsFixed };
}
