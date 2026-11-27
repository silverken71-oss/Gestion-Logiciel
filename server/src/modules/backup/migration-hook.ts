/**
 * Sauvegarde automatique avant migration (ENF-34) : à passer à `migrate(db, migrations,
 * { beforeApply: preMigrationBackupHook({...}) })` au démarrage (main.ts).
 *
 * - base vierge (aucune migration appliquée) : rien à sauvegarder ;
 * - installation non terminée (pas de clé publique) : impossible de chiffrer → ignorée (`onSkip`) ;
 * - sinon `gs-…-migr.gsbak` est écrite AVANT la première migration ; un échec arrête le démarrage
 *   (on ne migre pas sans filet).
 */
import type { Keystore } from '../../crypto/keystore.js';
import type { DbConnection } from '../../db/connection.js';
import { currentSchemaVersion, type Migration } from '../../db/migrate.js';
import { createReader, createWithTx } from '../../db/tx.js';
import { systemClock, type Clock } from '../../types.js';
import { createAuditService } from '../audit/service.js';
import { appVersion } from '../system/version.js';
import { backupsDir, rotateBackups } from './files.js';
import { loadBackupKeys, readSetting } from './keys.js';
import { writeBackupFile } from './writer.js';

export interface PreMigrationHookOptions {
  db: DbConnection;
  keystore: Keystore;
  dataDir: string;
  clock?: Clock;
  onSkip?: (reason: 'EMPTY_DATABASE' | 'NO_RECOVERY_KEY') => void;
  onBackup?: (name: string) => void;
}

export function preMigrationBackupHook(
  options: PreMigrationHookOptions,
): (pending: readonly Migration[]) => void {
  return (pending) => {
    const { db, keystore } = options;
    const clock = options.clock ?? systemClock;
    const fromVersion = currentSchemaVersion(db);
    if (fromVersion === 0) {
      options.onSkip?.('EMPTY_DATABASE');
      return;
    }
    const read = createReader(db);
    const keys = loadBackupKeys(read, keystore);
    if (!keys) {
      options.onSkip?.('NO_RECOVERY_KEY');
      return;
    }
    const audit = createAuditService({ keystore, clock });
    const verification = audit.verify(db);
    const cabinetName = readSetting(read, 'cabinetName');
    const written = writeBackupFile({
      db,
      keystore,
      dataDir: options.dataDir,
      keys,
      now: clock.now(),
      suffix: 'migr',
      reason: 'pre-migration',
      appVersion: appVersion(),
      cabinetName: typeof cabinetName === 'string' ? cabinetName : '',
      audit: verification,
    });
    const keep = readSetting(read, 'backup.keep');
    rotateBackups(backupsDir(options.dataDir), typeof keep === 'number' ? keep : 14);
    createWithTx(db)((tx) =>
      audit.record(tx, null, {
        action: 'BACKUP_CREATED',
        entityType: 'backup',
        entityId: written.name,
        data: {
          reason: 'pre-migration',
          sizeBytes: written.sizeBytes,
          auditOk: verification.ok,
          fromVersion,
          toVersion: pending[pending.length - 1]?.version ?? fromVersion,
        },
      }),
    );
    options.onBackup?.(written.name);
  };
}
