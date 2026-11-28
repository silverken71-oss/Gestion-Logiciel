/**
 * Restauration (§5.12) : téléversement en flux vers `data/tmp/rs-<aléatoire>` (taille bornée),
 * puis, avec le code de récupération : déchiffrement authentifié → contrôles (integrity_check,
 * foreign_key_check, application_id, version de schéma, schéma canonique (RT-01), empreinte, chaîne
 * d'audit) → migration de
 * la COPIE → sauvegarde préalable de l'état courant → remplacement atomique → réouverture.
 * Rien ne touche la base courante tant que la copie n'a pas passé tous les contrôles.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import {
  BackupFormatError,
  decryptBackup,
  readBackupHeader,
  type BackupHeader,
  type EntryLimits,
} from '../../crypto/backup-crypto.js';
import { Keystore } from '../../crypto/keystore.js';
import { RecoveryCodeError, unwrapPrivateKey } from '../../crypto/recovery-code.js';
import { randomToken } from '../../crypto/tokens.js';
import { APPLICATION_ID, openDatabase, type DbConnection } from '../../db/connection.js';
import { checkIntegrity } from '../../db/integrity.js';
import {
  currentSchemaVersion,
  loadMigrations,
  migrate,
  MigrationError,
  type Migration,
} from '../../db/migrate.js';
import {
  canonicalSchema,
  diffSchema,
  isSameSchema,
  readSchema,
  schemaFingerprint,
  type SchemaDiff,
} from '../../db/schema-fingerprint.js';
import { AppError } from '../../errors.js';
import { createAuditService } from '../audit/service.js';
import { systemClock } from '../../types.js';
import { ensureDir, moveFile, tmpDir } from './files.js';
import { sha256File, type BackupManifest } from './writer.js';

export const STAGING_TTL_MS = 60 * 60 * 1000;
export const MAX_RESTORE_ATTEMPTS = 5;
const STAGING_PREFIX = 'rs-';
const UPLOAD_FILE = 'upload.gsbak';
const META_FILE = 'meta.json';

export function stagingPath(dataDir: string, stagingId: string): string {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(stagingId)) throw AppError.of('NOT_FOUND');
  return join(tmpDir(dataDir), `${STAGING_PREFIX}${stagingId}`);
}

function invalid(reason: string, cause?: unknown): AppError {
  return AppError.of('BACKUP_INVALID', { reason }, { cause });
}

/**
 * Écrit le flux dans `file` en coupant au-delà de `max` octets (413), même sans `Content-Length`.
 * Le flux source n'est jamais détruit (sinon la réponse 413 ne partirait pas) : le reste est lu et
 * jeté.
 */
function receiveTo(stream: Readable, file: string, max: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const out = createWriteStream(file, { flags: 'wx', mode: 0o600 });
    let total = 0;
    let failed = false;
    const fail = (err: unknown): void => {
      if (failed) return;
      failed = true;
      stream.resume();
      out.once('close', () => reject(err instanceof Error ? err : new Error(String(err))));
      out.destroy();
    };
    stream.on('data', (chunk: Buffer) => {
      if (failed) return;
      total += chunk.length;
      if (total > max) {
        fail(AppError.of('PAYLOAD_TOO_LARGE', { maxBytes: max }));
        return;
      }
      if (!out.write(chunk)) {
        stream.pause();
        out.once('drain', () => stream.resume());
      }
    });
    stream.once('end', () => {
      if (!failed) out.end();
    });
    stream.once('error', fail);
    out.once('error', fail);
    out.once('finish', () => {
      if (!failed) resolve();
    });
  });
}

function toReadable(body: unknown): Readable {
  if (body && typeof (body as Readable).pipe === 'function') return body as Readable;
  throw AppError.of('VALIDATION_ERROR', undefined, { message: 'Corps binaire attendu' });
}

export interface StagedUpload {
  stagingId: string;
  header: BackupHeader;
}

/** Reçoit le flux et vérifie la forme de l'en-tête (pas encore son authenticité). */
export async function stageUpload(
  dataDir: string,
  body: unknown,
  maxBytes: number,
  now: Date,
): Promise<StagedUpload> {
  const stream = toReadable(body);
  const stagingId = randomToken(24);
  const dir = ensureDir(stagingPath(dataDir, stagingId));
  const file = join(dir, UPLOAD_FILE);
  try {
    writeFileSync(join(dir, META_FILE), JSON.stringify({ createdAt: now.toISOString() }), {
      mode: 0o600,
    });
    await receiveTo(stream, file, maxBytes);
    let header: BackupHeader;
    try {
      header = readBackupHeader(file).header;
    } catch (err) {
      throw invalid('HEADER', err);
    }
    return { stagingId, header };
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    if (err instanceof AppError) throw err;
    throw invalid('UPLOAD', err);
  }
}

/** Supprime les zones de transit de plus d'une heure (appelé à chaque usage et par le ménage). */
export function cleanupStaging(dataDir: string, now: Date): number {
  let removed = 0;
  let names: string[];
  try {
    names = readdirSync(tmpDir(dataDir));
  } catch {
    return 0;
  }
  for (const name of names) {
    if (!name.startsWith(STAGING_PREFIX)) continue;
    const dir = join(tmpDir(dataDir), name);
    let createdAt: number;
    try {
      createdAt = Date.parse(
        (JSON.parse(readFileSync(join(dir, META_FILE), 'utf8')) as { createdAt: string }).createdAt,
      );
    } catch {
      createdAt = 0;
    }
    if (!(now.getTime() - createdAt < STAGING_TTL_MS)) {
      rmSync(dir, { recursive: true, force: true });
      removed++;
    }
  }
  return removed;
}

export interface VerifiedBackup {
  header: BackupHeader;
  manifest: BackupManifest;
  masterKey: Buffer;
  /** Base déchiffrée, contrôlée et migrée, prête à remplacer la base courante. */
  dbPath: string;
  auditChecked: number;
  /** Chaîne d'audit intègre ; `false` seulement si la rupture était déclarée dans le manifest. */
  auditOk: boolean;
  auditFirstBrokenId: number | null;
  /** Empreinte SHA-256 du schéma restauré (identique au schéma canonique de sa version). */
  schemaFingerprint: string;
  stockMismatches: number;
}

/** Erreur de schéma : la base restaurée diffère du schéma produit par les migrations connues. */
export class SchemaMismatchError extends Error {
  readonly diff: SchemaDiff;
  constructor(diff: SchemaDiff) {
    super('Schéma de la base restaurée différent du schéma canonique');
    this.name = 'SchemaMismatchError';
    this.diff = diff;
  }
}

/**
 * RT-01 : `schema_migrations` doit contenir exactement les versions 1..v avec les sommes connues,
 * et `sqlite_schema` doit être identique au schéma obtenu en appliquant ces migrations sur une
 * base vierge (aucune table, vue, index ou trigger ajouté, retiré ou modifié). Renvoie l'empreinte.
 */
export function assertCanonicalSchema(
  conn: DbConnection,
  known: readonly Migration[],
  version: number,
): string {
  const applied = conn
    .prepare('SELECT version, sha256 FROM schema_migrations ORDER BY version')
    .all() as unknown as { version: number; sha256: string }[];
  const contiguous =
    applied.length === version &&
    applied.every((row, i) => row.version === i + 1 && row.sha256 === known[i]?.sha256);
  if (!contiguous) throw invalid('SCHEMA_MIGRATIONS');
  const actual = readSchema(conn);
  const diff = diffSchema(canonicalSchema(known, version), actual);
  if (!isSameSchema(diff)) throw invalid('SCHEMA_MISMATCH', new SchemaMismatchError(diff));
  return schemaFingerprint(actual);
}

/** Déchiffre et vérifie une sauvegarde mise en transit. Ne modifie pas la base courante. */
export async function decryptAndVerify(options: {
  file: string;
  outDir: string;
  recoveryCode: string;
  limits?: Partial<EntryLimits>;
}): Promise<VerifiedBackup> {
  let header: BackupHeader;
  try {
    header = readBackupHeader(options.file).header;
  } catch (err) {
    throw invalid('HEADER', err);
  }
  let privateKey: Buffer;
  try {
    privateKey = await unwrapPrivateKey(header.wrappedPrivateKey, options.recoveryCode);
  } catch (err) {
    if (err instanceof RecoveryCodeError) throw AppError.of('RECOVERY_CODE_INVALID');
    throw err;
  }
  rmSync(options.outDir, { recursive: true, force: true });
  try {
    decryptBackup({
      path: options.file,
      privateKey,
      outDir: options.outDir,
      ...(options.limits ? { limits: options.limits } : {}),
    });
  } catch (err) {
    throw invalid(err instanceof BackupFormatError ? 'TAMPERED' : 'DECRYPT', err);
  } finally {
    privateKey.fill(0);
  }
  return verifyExtracted(options.outDir, header);
}

function verifyExtracted(dir: string, header: BackupHeader): VerifiedBackup {
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as BackupManifest;
  } catch (err) {
    throw invalid('MANIFEST', err);
  }
  if (manifest.format !== 1 || typeof manifest.db?.sha256 !== 'string') throw invalid('MANIFEST');
  const masterKey = readFileSync(join(dir, 'master.key'));
  if (masterKey.length !== 32) throw invalid('MASTER_KEY');
  const dbPath = join(dir, 'stock.db');
  if (sha256File(dbPath) !== manifest.db.sha256) throw invalid('DB_CHECKSUM');

  const known = loadMigrations();
  let conn: DbConnection;
  try {
    conn = openDatabase({ path: dbPath, readOnly: true });
  } catch (err) {
    throw invalid('NOT_A_DATABASE', err);
  }
  let auditChecked: number;
  let auditOk: boolean;
  let auditFirstBrokenId: number | null;
  let fingerprint: string;
  let stockMismatches: number;
  try {
    const appId = Number(
      Object.values(conn.prepare('PRAGMA application_id').get() as Record<string, unknown>)[0],
    );
    if (appId !== APPLICATION_ID) throw invalid('APPLICATION_ID');
    const report = checkIntegrity(conn);
    if (report.integrityCheck.length !== 1 || report.integrityCheck[0] !== 'ok') {
      throw invalid('INTEGRITY_CHECK');
    }
    if (report.foreignKeyViolations > 0) throw invalid('FOREIGN_KEYS');
    stockMismatches = report.stockMismatches.length;
    const version = currentSchemaVersion(conn);
    if (version < 1) throw invalid('EMPTY_DATABASE');
    if (version > known.length) throw invalid('SCHEMA_NEWER');
    fingerprint = assertCanonicalSchema(conn, known, version);
    // Chaîne d'audit recalculée avec la clé maîtresse DE LA SAUVEGARDE.
    const verification = createAuditService({
      keystore: new Keystore(masterKey),
      clock: systemClock,
    }).verify(conn);
    // Une rupture déjà constatée au moment de la sauvegarde (manifest) n'empêche pas de restaurer.
    if (!verification.ok && manifest.audit?.ok !== false) throw invalid('AUDIT_CHAIN');
    auditChecked = verification.checked;
    auditOk = verification.ok;
    auditFirstBrokenId = verification.ok ? null : (verification.firstBrokenId ?? null);
  } finally {
    conn.close();
  }

  // Migration de la copie (contrôle des sommes des migrations déjà appliquées) et purge des sessions.
  try {
    const rw = openDatabase({ path: dbPath });
    try {
      migrate(rw, known);
      rw.exec('DELETE FROM sessions');
      rw.exec('PRAGMA journal_mode = DELETE');
    } finally {
      rw.close();
    }
  } catch (err) {
    throw invalid(err instanceof MigrationError ? 'MIGRATION' : 'DATABASE', err);
  }
  return {
    header,
    manifest,
    masterKey,
    dbPath,
    auditChecked,
    auditOk,
    auditFirstBrokenId,
    schemaFingerprint: fingerprint,
    stockMismatches,
  };
}

/**
 * Remplace la base courante par la base vérifiée (renommages sous connexion fermée). En cas
 * d'échec de réouverture, l'ancienne base est remise en place.
 */
export function swapDatabase(db: DbConnection, verifiedDbPath: string): void {
  const target = db.path;
  const old = `${target}.pre-restore-${randomBytes(6).toString('hex')}`;
  const sidecars = (): void => {
    rmSync(`${target}-wal`, { force: true });
    rmSync(`${target}-shm`, { force: true });
  };
  try {
    db.replaceFile(() => {
      renameSync(target, old);
      sidecars();
      try {
        moveFile(verifiedDbPath, target);
      } catch (err) {
        renameSync(old, target);
        throw err;
      }
    });
  } catch (err) {
    if (existsSync(old)) {
      db.replaceFile(() => {
        rmSync(target, { force: true });
        sidecars();
        renameSync(old, target);
      });
    }
    throw err;
  }
  rmSync(old, { force: true });
}

/** Installe la clé maîtresse de la sauvegarde si elle diffère (sauvegarde restaurée d'un autre poste). */
export function installMasterKey(dataDir: string, keystore: Keystore, masterKey: Buffer): boolean {
  const current = keystore.exportMasterKey();
  try {
    if (timingSafeEqual(current, masterKey)) return false;
  } finally {
    current.fill(0);
  }
  const dir = ensureDir(join(dataDir, 'keys'));
  const file = join(dir, 'master.key');
  const tmp = join(dir, `master.key.${randomBytes(6).toString('hex')}.tmp`);
  writeFileSync(tmp, masterKey, { mode: 0o600, flag: 'wx' });
  if (existsSync(file)) {
    renameSync(file, join(dir, `master.key.pre-restore-${Date.now()}`));
  }
  renameSync(tmp, file);
  keystore.replaceMaster(masterKey);
  return true;
}

export const STAGING_UPLOAD_FILE = UPLOAD_FILE;
