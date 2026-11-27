/**
 * Stockage de la paire de clés de sauvegarde : clé publique dans `settings` (`backup.publicKey`),
 * clé privée ENVELOPPÉE (par le code de récupération) dans `secrets`, chiffrée en plus par la clé
 * maîtresse (`backup-wrap`). Le code de récupération lui-même n'est jamais stocké.
 */
import { getSecret, putSecret } from '../../crypto/aead.js';
import type { Keystore } from '../../crypto/keystore.js';
import {
  createRecoveryMaterial,
  parseWrappedPrivateKey,
  publicKeyFingerprint,
  type RecoveryMaterial,
  type RecoveryOptions,
  type WrappedPrivateKey,
} from '../../crypto/recovery-code.js';
import type { Tx } from '../../db/tx.js';

export interface BackupKeys {
  publicKey: string;
  wrappedPrivateKey: WrappedPrivateKey;
  fingerprint: string;
}

/** Lecture d'un réglage JSON (`undefined` si absent ou illisible). */
export function readSetting(tx: Tx, key: string): unknown {
  const row = tx.get<{ value_json: string }>('SELECT value_json FROM settings WHERE key = ?', [
    key,
  ]);
  if (!row) return undefined;
  try {
    return JSON.parse(row.value_json) as unknown;
  } catch {
    return undefined;
  }
}

export function writeSetting(
  tx: Tx,
  key: string,
  value: unknown,
  now: Date,
  userId: number | null,
): void {
  tx.run(
    `INSERT INTO settings (key, value_json, updated_at, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json,
       updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    [key, JSON.stringify(value), now.toISOString(), userId],
  );
}

/** Clés configurées, ou `null` (installation non terminée). */
export function loadBackupKeys(tx: Tx, keystore: Keystore): BackupKeys | null {
  const publicKey = readSetting(tx, 'backup.publicKey');
  if (typeof publicKey !== 'string' || publicKey === '') return null;
  const wrapped = getSecret(tx, keystore, 'backup_private_key_wrapped');
  if (!wrapped) return null;
  return {
    publicKey,
    wrappedPrivateKey: parseWrappedPrivateKey(JSON.parse(wrapped.toString('utf8'))),
    fingerprint: publicKeyFingerprint(publicKey),
  };
}

/** Enregistre une paire (installation ou rotation), dans la transaction de l'appelant. */
export function storeRecoveryMaterial(
  tx: Tx,
  keystore: Keystore,
  material: Pick<RecoveryMaterial, 'publicKey' | 'wrappedPrivateKey'>,
  now: Date,
  userId: number | null,
): void {
  writeSetting(tx, 'backup.publicKey', material.publicKey, now, userId);
  putSecret(
    tx,
    keystore,
    'backup_private_key_wrapped',
    JSON.stringify(material.wrappedPrivateKey),
    now,
  );
}

/**
 * Pour l'assistant d'installation (WP1) : génère le matériel HORS transaction (scrypt est
 * asynchrone), puis l'enregistrer avec `storeRecoveryMaterial` dans la transaction du setup et
 * renvoyer `recoveryCode` une seule fois au client (`POST /setup` → `recoveryCode`).
 */
export function prepareRecoveryMaterial(options?: RecoveryOptions): Promise<RecoveryMaterial> {
  return createRecoveryMaterial(options);
}
