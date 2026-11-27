/**
 * Écriture d'une sauvegarde `.gsbak` (synchrone) : copie cohérente de la base par `VACUUM INTO`,
 * retrait des sessions de la copie, puis chiffrement (manifest + base + master.key).
 * Utilisée par la sauvegarde manuelle/automatique et par le hook pré-migration.
 */
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, openSync, readSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { encryptBackup } from '../../crypto/backup-crypto.js';
import type { Keystore } from '../../crypto/keystore.js';
import { openDatabase, type DbConnection } from '../../db/connection.js';
import { currentSchemaVersion } from '../../db/migrate.js';
import type { BackupKeys } from './keys.js';
import { backupsDir, ensureDir, freeBackupName, tmpDir } from './files.js';

export const MANIFEST_FORMAT = 1;

export interface BackupManifest {
  format: 1;
  createdAt: string;
  appVersion: string;
  schemaVersion: number;
  cabinetName: string;
  reason: string;
  db: { bytes: number; sha256: string };
  audit: { ok: boolean; checked: number; lastHmac: string | null };
}

export interface WriteBackupInput {
  db: DbConnection;
  keystore: Keystore;
  dataDir: string;
  keys: BackupKeys;
  now: Date;
  suffix?: string;
  reason: string;
  appVersion: string;
  cabinetName: string;
  audit: { ok: boolean; checked: number; lastHmac?: string };
}

export interface WrittenBackup {
  name: string;
  path: string;
  sizeBytes: number;
}

export function sha256File(path: string): string {
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      hash.update(buf.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

export function writeBackupFile(input: WriteBackupInput): WrittenBackup {
  if (input.db.inTransaction) throw new Error('Sauvegarde impossible pendant une transaction');
  const outDir = ensureDir(backupsDir(input.dataDir));
  const work = ensureDir(
    join(ensureDir(tmpDir(input.dataDir)), `bk-${randomBytes(12).toString('hex')}`),
  );
  try {
    const copy = join(work, 'stock.db');
    // Copie cohérente et compacte, sans verrou long (§5.12).
    input.db.prepare('VACUUM INTO ?').run(copy);
    const scrub = openDatabase({ path: copy });
    try {
      // Les jetons de session (hachés) n'ont rien à faire dans une sauvegarde.
      scrub.exec('DELETE FROM sessions');
      scrub.exec('PRAGMA journal_mode = DELETE');
    } finally {
      scrub.close();
    }

    const manifest: BackupManifest = {
      format: MANIFEST_FORMAT,
      createdAt: input.now.toISOString(),
      appVersion: input.appVersion,
      schemaVersion: currentSchemaVersion(input.db),
      cabinetName: input.cabinetName,
      reason: input.reason,
      db: { bytes: statSync(copy).size, sha256: sha256File(copy) },
      audit: {
        ok: input.audit.ok,
        checked: input.audit.checked,
        lastHmac: input.audit.lastHmac ?? null,
      },
    };

    const name = freeBackupName(outDir, input.now, input.suffix);
    const final = join(outDir, name);
    const part = `${final}.part`;
    rmSync(part, { force: true });
    const master = input.keystore.exportMasterKey();
    try {
      encryptBackup({
        outPath: part,
        recipientPublicKey: input.keys.publicKey,
        header: {
          createdAt: manifest.createdAt,
          appVersion: manifest.appVersion,
          cabinetName: manifest.cabinetName,
          schemaVersion: manifest.schemaVersion,
          keyFingerprint: input.keys.fingerprint,
          wrappedPrivateKey: input.keys.wrappedPrivateKey,
        },
        entries: [
          { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest), 'utf8') },
          { name: 'stock.db', path: copy },
          { name: 'master.key', data: master },
        ],
      });
    } catch (err) {
      rmSync(part, { force: true });
      throw err;
    } finally {
      master.fill(0);
    }
    renameSync(part, final);
    return { name, path: final, sizeBytes: statSync(final).size };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
