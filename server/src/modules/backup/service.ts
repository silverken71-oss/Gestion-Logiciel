/**
 * Service de sauvegarde (§5.12, ENF-30 à 35) : réglages, sauvegarde manuelle/automatique,
 * copie externe, rotation, téléchargement, restauration complète, rotation du code de récupération.
 * Toute action est auditée ; aucun secret (code, clé) n'est journalisé.
 */
import { scrypt, timingSafeEqual } from 'node:crypto';
import { lstatSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { routes } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import type { EntryLimits } from '../../crypto/backup-crypto.js';
import { createRecoveryMaterial } from '../../crypto/recovery-code.js';
import { AppError } from '../../errors.js';
import type { Actor } from '../../types.js';
import { appVersion } from '../system/version.js';
import {
  backupFileStat,
  backupsDir,
  checkExternalDir,
  copyBackupTo,
  ExternalDirError,
  listBackups,
  rotateBackups,
  validateExternalDir,
  type BackupFileInfo,
} from './files.js';
import { loadBackupKeys, readSetting, storeRecoveryMaterial, writeSetting } from './keys.js';
import {
  cleanupStaging,
  decryptAndVerify,
  installMasterKey,
  MAX_RESTORE_ATTEMPTS,
  stageUpload,
  stagingPath,
  STAGING_UPLOAD_FILE,
  swapDatabase,
} from './restore.js';
import { sha256File, writeBackupFile } from './writer.js';

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/** ENF-33 : rappel si aucune copie externe depuis plus de 7 jours. */
export const EXTERNAL_COPY_REMINDER_MS = 7 * 24 * 60 * 60 * 1000;

export interface BackupSettingsView {
  externalDir: string | null;
  keep: number;
  dailyTime: string;
  lastBackupAt: string | null;
  lastExternalCopyAt: string | null;
}

export interface CreateBackupResult {
  name: string;
  sizeBytes: number;
  externalCopied: boolean;
  rotated: number;
}

export interface BackupServiceOptions {
  /** log2(N) scrypt pour les nouveaux codes (tests uniquement ; défaut 17). */
  recoveryCostLog2?: number;
  /** Taille maximale d'un téléversement (défaut : `bodyLimit` de la route, 500 Mo). */
  maxUploadBytes?: number;
  restoreLimits?: Partial<EntryLimits>;
  /** Vérification du mot de passe (défaut : format scrypt du §3 ; WP1 peut fournir le sien). */
  verifyPassword?: (passwordHash: string, password: string) => Promise<boolean>;
}

/** Vérifie un hachage `$scrypt$v=1$ln=17,r=8,p=1$<sel b64>$<hash b64>` (§3) à temps constant. */
export async function verifyScryptHash(passwordHash: string, password: string): Promise<boolean> {
  const parts = passwordHash.split('$');
  if (parts.length !== 6 || parts[1] !== 'scrypt' || parts[2] !== 'v=1') return false;
  const params = /^ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})$/.exec(parts[3]!);
  if (!params) return false;
  const [ln, r, p] = [Number(params[1]), Number(params[2]), Number(params[3])];
  if (ln < 10 || ln > 20 || r < 1 || r > 32 || p < 1 || p > 4) return false;
  const salt = Buffer.from(parts[4]!, 'base64');
  const expected = Buffer.from(parts[5]!, 'base64');
  if (salt.length < 8 || expected.length < 16) return false;
  const actual = await scryptAsync(password.normalize('NFC'), salt, expected.length, {
    N: 2 ** ln,
    r,
    p,
    maxmem: 256 * 2 ** ln * r + 8 * 1024 * 1024,
  });
  return timingSafeEqual(actual, expected);
}

export type BackupService = ReturnType<typeof createBackupService>;

export function createBackupService(deps: AppDeps, options: BackupServiceOptions = {}) {
  const localDir = backupsDir(deps.dataDir);
  const maxUpload = options.maxUploadBytes ?? routes.uploadRestore.bodyLimit;
  const verifyPassword = options.verifyPassword ?? verifyScryptHash;
  const restoreAttempts = new Map<string, number>();
  /** Une seule restauration à la fois (étapes asynchrones : scrypt). */
  let restoring = false;

  const now = (): Date => deps.clock.now();

  function externalDir(): string | null {
    const v = readSetting(deps.read, 'backup.externalDir');
    return typeof v === 'string' && v !== '' ? v : null;
  }

  /**
   * Dossier externe revérifié à chaque usage (RT-04) : s'il a été remplacé entre-temps par un lien
   * symbolique ou déplacé, il n'est plus utilisé (`reason` renseignée).
   */
  function safeExternalDir(): { dir: string | null; rejected: string | null } {
    const ext = externalDir();
    if (!ext) return { dir: null, rejected: null };
    try {
      const real = checkExternalDir(ext, deps.dataDir);
      return real === ext ? { dir: ext, rejected: null } : { dir: null, rejected: 'MOVED' };
    } catch (err) {
      return { dir: null, rejected: err instanceof ExternalDirError ? err.reason : 'INVALID' };
    }
  }

  function keepCount(): number {
    const v = readSetting(deps.read, 'backup.keep');
    return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 90 ? v : 14;
  }

  function list(): BackupFileInfo[] {
    const ext = safeExternalDir().dir;
    return [...listBackups(localDir, 'local'), ...(ext ? listBackups(ext, 'external') : [])];
  }

  function latest(location: 'local' | 'external'): string | null {
    const dir = location === 'local' ? localDir : safeExternalDir().dir;
    if (!dir) return null;
    return listBackups(dir, location)[0]?.createdAt ?? null;
  }

  function getSettings(): BackupSettingsView {
    const dailyTime = readSetting(deps.read, 'backup.dailyTime');
    return {
      externalDir: externalDir(),
      keep: keepCount(),
      dailyTime: typeof dailyTime === 'string' ? dailyTime : '02:30',
      lastBackupAt: latest('local'),
      lastExternalCopyAt: latest('external'),
    };
  }

  function putSettings(
    actor: Actor,
    ip: string,
    input: { externalDir?: string | null | undefined; keep: number; dailyTime: string },
  ): BackupSettingsView {
    const before = getSettings();
    let ext = before.externalDir;
    if (input.externalDir === null) ext = null;
    else if (input.externalDir !== undefined) {
      try {
        ext = validateExternalDir(input.externalDir, deps.dataDir);
      } catch (err) {
        if (!(err instanceof ExternalDirError)) throw err;
        // RT-04 : toute tentative refusée est tracée (chemin demandé et motif).
        recordFailure(actor, ip, {
          stage: 'settings',
          error: 'EXTERNAL_DIR_REJECTED',
          reason: err.reason,
          externalDir: input.externalDir,
        });
        throw AppError.of('VALIDATION_ERROR', undefined, {
          fields: { externalDir: err.message },
        });
      }
    }
    const at = now();
    deps.withTx((tx) => {
      writeSetting(tx, 'backup.externalDir', ext ?? '', at, actor.userId);
      writeSetting(tx, 'backup.keep', input.keep, at, actor.userId);
      writeSetting(tx, 'backup.dailyTime', input.dailyTime, at, actor.userId);
      deps.audit.record(tx, actor, {
        action: 'SETTINGS_UPDATED',
        entityType: 'settings',
        entityId: 'backup',
        ip,
        data: {
          before: {
            externalDir: before.externalDir,
            keep: before.keep,
            dailyTime: before.dailyTime,
          },
          after: { externalDir: ext, keep: input.keep, dailyTime: input.dailyTime },
        },
      });
    });
    return getSettings();
  }

  function recordFailure(
    actor: Actor | null,
    ip: string | null,
    data: Record<string, unknown>,
  ): void {
    try {
      deps.withTx((tx) => deps.audit.record(tx, actor, { action: 'BACKUP_FAILED', ip, data }));
    } catch {
      /* l'échec d'audit ne masque pas l'erreur d'origine */
    }
  }

  /** Sauvegarde complète (synchrone) : vérification d'audit, écriture, copie externe, rotation. */
  function create(input: {
    actor: Actor | null;
    ip?: string | null;
    suffix?: string;
    reason: 'manual' | 'auto' | 'pre-restore' | 'pre-purge';
  }): CreateBackupResult {
    const ip = input.ip ?? null;
    const keys = loadBackupKeys(deps.read, deps.keystore);
    if (!keys) {
      throw AppError.of(
        'CONFLICT',
        { reason: 'RECOVERY_KEY_MISSING' },
        {
          message: 'Aucune clé de sauvegarde : terminez l’installation (code de récupération).',
        },
      );
    }
    const verification = deps.audit.verify(deps.db);
    const cabinetName = readSetting(deps.read, 'cabinetName');
    let written;
    try {
      written = writeBackupFile({
        db: deps.db,
        keystore: deps.keystore,
        dataDir: deps.dataDir,
        keys,
        now: now(),
        ...(input.suffix ? { suffix: input.suffix } : {}),
        reason: input.reason,
        appVersion: appVersion(),
        cabinetName: typeof cabinetName === 'string' ? cabinetName : '',
        audit: verification,
      });
    } catch (err) {
      recordFailure(input.actor, ip, { reason: input.reason, stage: 'write' });
      throw err;
    }

    const keep = keepCount();
    let externalCopied = false;
    let externalError: string | null = null;
    const { dir: ext, rejected } = safeExternalDir();
    if (rejected) externalError = `UNSAFE_DIR:${rejected}`;
    if (ext) {
      try {
        copyBackupTo(written.path, ext, written.name);
        externalCopied = true;
        rotateBackups(ext, keep);
      } catch (err) {
        externalError = (err as NodeJS.ErrnoException).code ?? 'COPY_FAILED';
      }
    }
    const rotated = rotateBackups(localDir, keep).length;

    deps.withTx((tx) => {
      if (!verification.ok) {
        deps.audit.record(tx, input.actor, {
          action: 'AUDIT_VERIFIED',
          ip,
          data: { ok: false, firstBrokenId: verification.firstBrokenId, context: 'backup' },
        });
      }
      deps.audit.record(tx, input.actor, {
        action: 'BACKUP_CREATED',
        entityType: 'backup',
        entityId: written.name,
        ip,
        data: {
          reason: input.reason,
          sizeBytes: written.sizeBytes,
          auditOk: verification.ok,
          externalCopied,
          rotated,
        },
      });
      if (externalError) {
        deps.audit.record(tx, input.actor, {
          action: 'BACKUP_FAILED',
          entityType: 'backup',
          entityId: written.name,
          ip,
          data: { stage: 'external', error: externalError },
        });
      }
    });
    return { name: written.name, sizeBytes: written.sizeBytes, externalCopied, rotated };
  }

  function download(name: string, actor: Actor, ip: string): Uint8Array<ArrayBuffer> {
    let dir: string | null = null;
    if (backupFileStat(localDir, name)) dir = localDir;
    else {
      const ext = safeExternalDir().dir;
      if (ext && backupFileStat(ext, name)) dir = ext;
    }
    if (!dir) throw AppError.of('NOT_FOUND');
    const data = readFileSync(join(dir, name));
    deps.withTx((tx) =>
      deps.audit.record(tx, actor, {
        action: 'BACKUP_DOWNLOADED',
        entityType: 'backup',
        entityId: name,
        ip,
        data: { sizeBytes: data.length },
      }),
    );
    return data;
  }

  async function rotateRecoveryCode(
    actor: Actor,
    ip: string,
    currentPassword: string,
  ): Promise<{ recoveryCode: string; fingerprint: string }> {
    const user = deps.read.get<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = ? AND is_active = 1',
      [actor.userId],
    );
    if (!user || !(await verifyPassword(user.password_hash, currentPassword))) {
      throw AppError.of('VALIDATION_ERROR', undefined, {
        fields: { currentPassword: 'Mot de passe incorrect' },
      });
    }
    const material = await createRecoveryMaterial(
      options.recoveryCostLog2 !== undefined ? { costLog2: options.recoveryCostLog2 } : {},
    );
    deps.withTx((tx) => {
      storeRecoveryMaterial(tx, deps.keystore, material, now(), actor.userId);
      deps.audit.record(tx, actor, {
        action: 'RECOVERY_CODE_ROTATED',
        ip,
        data: { fingerprint: material.fingerprint },
      });
    });
    return { recoveryCode: material.recoveryCode, fingerprint: material.fingerprint };
  }

  async function stage(body: unknown, actor: Actor, ip: string) {
    cleanupStaging(deps.dataDir, now());
    try {
      const staged = await stageUpload(deps.dataDir, body, maxUpload, now());
      return {
        stagingId: staged.stagingId,
        createdAt: staged.header.createdAt,
        appVersion: staged.header.appVersion,
        cabinetName: staged.header.cabinetName,
      };
    } catch (err) {
      recordFailure(actor, ip, {
        stage: 'upload',
        error: err instanceof AppError ? err.code : 'UPLOAD_FAILED',
      });
      throw err;
    }
  }

  async function applyRestore(
    stagingId: string,
    recoveryCode: string,
    actor: Actor,
    ip: string,
  ): Promise<void> {
    if (restoring) throw AppError.of('SERVICE_BUSY');
    restoring = true;
    try {
      cleanupStaging(deps.dataDir, now());
      const dir = stagingPath(deps.dataDir, stagingId);
      const file = join(dir, STAGING_UPLOAD_FILE);
      if (!backupFileExists(file)) throw AppError.of('NOT_FOUND');

      let verified;
      try {
        verified = await decryptAndVerify({
          file,
          outDir: join(dir, 'extracted'),
          recoveryCode,
          ...(options.restoreLimits ? { limits: options.restoreLimits } : {}),
        });
      } catch (err) {
        const code = err instanceof AppError ? err.code : 'INTERNAL_ERROR';
        if (code === 'RECOVERY_CODE_INVALID') {
          const attempts = (restoreAttempts.get(stagingId) ?? 0) + 1;
          restoreAttempts.set(stagingId, attempts);
          if (attempts >= MAX_RESTORE_ATTEMPTS) {
            restoreAttempts.delete(stagingId);
            rmSync(dir, { recursive: true, force: true });
          }
        } else {
          rmSync(join(dir, 'extracted'), { recursive: true, force: true });
        }
        recordFailure(actor, ip, {
          stage: 'restore',
          error: code,
          reason: err instanceof AppError ? err.details?.reason : undefined,
        });
        throw err;
      }

      // Traçabilité (RT-01) : auteur et tête de chaîne d'audit lus AVANT le remplacement, empreinte
      // du fichier téléversé ; consignés dans la NOUVELLE base.
      const restorer = deps.read.get<{ username: string; display_name: string }>(
        'SELECT username, display_name FROM users WHERE id = ?',
        [actor.userId],
      );
      const previousAuditHead = deps.audit.lastHmac(deps.read);
      const backupSha256 = sha256File(file);

      // Sauvegarde préalable de l'état courant (si des clés existent : sinon base vierge).
      let preRestoreBackup: string | null = null;
      if (loadBackupKeys(deps.read, deps.keystore)) {
        preRestoreBackup = create({ actor, ip, suffix: 'pre', reason: 'pre-restore' }).name;
      }

      swapDatabase(deps.db, verified.dbPath);
      const masterKeyReplaced = installMasterKey(deps.dataDir, deps.keystore, verified.masterKey);
      verified.masterKey.fill(0);

      deps.withTx((tx) => {
        tx.run('DELETE FROM sessions');
        // L'auteur n'existe pas forcément dans la base restaurée (clé étrangère).
        const known = tx.get<{ id: number }>('SELECT id FROM users WHERE id = ?', [actor.userId]);
        if (!verified.auditOk) {
          // Rupture déclarée dans le manifest : restauration acceptée mais signalée explicitement.
          deps.audit.record(tx, known ? actor : null, {
            action: 'AUDIT_VERIFIED',
            ip,
            data: {
              ok: false,
              context: 'restore',
              checked: verified.auditChecked,
              firstBrokenId: verified.auditFirstBrokenId,
            },
          });
        }
        deps.audit.record(tx, known ? actor : null, {
          action: 'BACKUP_RESTORED',
          entityType: 'backup',
          ip,
          data: {
            backupCreatedAt: verified.header.createdAt,
            backupAppVersion: verified.header.appVersion,
            schemaVersion: verified.manifest.schemaVersion,
            auditChecked: verified.auditChecked,
            auditOk: verified.auditOk,
            backupSha256,
            dbSha256: verified.manifest.db.sha256,
            schemaFingerprint: verified.schemaFingerprint,
            previousAuditHead,
            restoredBy: {
              userId: actor.userId,
              username: restorer?.username ?? null,
              displayName: restorer?.display_name ?? null,
            },
            stockMismatches: verified.stockMismatches,
            preRestoreBackup,
            masterKeyReplaced,
            ...(known ? {} : { restoredByUserIdBeforeRestore: actor.userId }),
          },
        });
      });
      restoreAttempts.delete(stagingId);
      rmSync(dir, { recursive: true, force: true });
    } finally {
      restoring = false;
    }
  }

  function externalCopyOverdue(at: Date = now()): boolean {
    const last = latest('external');
    return !last || at.getTime() - Date.parse(last) > EXTERNAL_COPY_REMINDER_MS;
  }

  return {
    getSettings,
    putSettings,
    list,
    create,
    download,
    rotateRecoveryCode,
    stage,
    applyRestore,
    externalCopyOverdue,
    lastBackupAt: (): string | null => latest('local'),
    cleanupStaging: (): number => cleanupStaging(deps.dataDir, now()),
  };
}

function backupFileExists(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

const services = new WeakMap<AppDeps, BackupService>();

/** Instance unique par application (routes, job, audit) ; options prises au premier appel. */
export function backupServiceFor(deps: AppDeps, options?: BackupServiceOptions): BackupService {
  let service = services.get(deps);
  if (!service) {
    service = createBackupService(deps, options);
    services.set(deps, service);
  }
  return service;
}
