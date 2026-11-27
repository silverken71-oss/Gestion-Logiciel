/**
 * Chiffrement authentifié AES-256-GCM (§5.10) : nonce aléatoire 96 bits, étiquette 128 bits,
 * données associées (AAD) obligatoires pour lier le chiffré à son contexte (ex. nom du secret).
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { SecretName } from '@gestion-stock/shared';
import type { Tx } from '../db/tx.js';
import type { Keystore } from './keystore.js';

export const NONCE_BYTES = 12;
export const TAG_BYTES = 16;

export interface Sealed {
  nonce: Buffer;
  ciphertext: Buffer;
  tag: Buffer;
}

export class DecryptionError extends Error {
  constructor() {
    super('Déchiffrement impossible (clé incorrecte ou données altérées)');
    this.name = 'DecryptionError';
  }
}

function checkKey(key: Uint8Array): void {
  if (key.length !== 32) throw new Error('AES-256-GCM : clé de 32 octets attendue');
}

export function seal(
  key: Uint8Array,
  plaintext: Uint8Array | string,
  aad: Uint8Array | string,
): Sealed {
  checkKey(key);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(typeof aad === 'string' ? Buffer.from(aad, 'utf8') : aad);
  const data = typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : plaintext;
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
  return { nonce, ciphertext, tag: cipher.getAuthTag() };
}

export function open(key: Uint8Array, sealed: Sealed, aad: Uint8Array | string): Buffer {
  checkKey(key);
  if (sealed.nonce.length !== NONCE_BYTES || sealed.tag.length !== TAG_BYTES) {
    throw new DecryptionError();
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, sealed.nonce, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(typeof aad === 'string' ? Buffer.from(aad, 'utf8') : aad);
    decipher.setAuthTag(sealed.tag);
    return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]);
  } catch {
    throw new DecryptionError();
  }
}

// ---- Table `secrets` (AAD = nom du secret) ----

/** Sous-clé utilisée pour chaque secret stocké. */
const SECRET_PURPOSE = {
  smtp_password: 'smtp',
  tls_ca_key: 'tls-ca',
  backup_private_key_wrapped: 'backup-wrap',
} as const satisfies Record<SecretName, string>;

export function putSecret(
  tx: Tx,
  keystore: Keystore,
  name: SecretName,
  plaintext: Uint8Array | string,
  now: Date,
): void {
  const s = seal(keystore.subkey(SECRET_PURPOSE[name]), plaintext, name);
  tx.run(
    `INSERT INTO secrets (name, key_id, nonce, ciphertext, tag, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (name) DO UPDATE SET key_id = excluded.key_id, nonce = excluded.nonce,
       ciphertext = excluded.ciphertext, tag = excluded.tag, updated_at = excluded.updated_at`,
    [name, keystore.keyId, s.nonce, s.ciphertext, s.tag, now.toISOString()],
  );
}

/** Déchiffre un secret au moment de l'usage ; `null` s'il n'existe pas. Ne jamais journaliser. */
export function getSecret(tx: Tx, keystore: Keystore, name: SecretName): Buffer | null {
  const row = tx.get<{ nonce: Uint8Array; ciphertext: Uint8Array; tag: Uint8Array }>(
    'SELECT nonce, ciphertext, tag FROM secrets WHERE name = ?',
    [name],
  );
  if (!row) return null;
  return open(
    keystore.subkey(SECRET_PURPOSE[name]),
    {
      nonce: Buffer.from(row.nonce),
      ciphertext: Buffer.from(row.ciphertext),
      tag: Buffer.from(row.tag),
    },
    name,
  );
}

export function deleteSecret(tx: Tx, name: SecretName): void {
  tx.run('DELETE FROM secrets WHERE name = ?', [name]);
}
