/**
 * Fichiers de sauvegarde : noms générés par le serveur uniquement, liste, rotation, dossier externe.
 * Seuls les fichiers au motif `BACKUP_NAME_RE` sont listés, téléchargés ou supprimés (§5.12) ; les
 * liens symboliques sont ignorés.
 */
import { randomBytes } from 'node:crypto';
import {
  constants as fsConstants,
  copyFileSync,
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
} from 'node:fs';
import {
  dirname,
  isAbsolute,
  join,
  parse as parsePath,
  posix as posixPath,
  relative,
  resolve,
  sep,
  win32 as win32Path,
} from 'node:path';
import { BACKUP_NAME_RE } from '@gestion-stock/shared/schemas/backup';
import { AppError } from '../../errors.js';

export interface BackupFileInfo {
  name: string;
  location: 'local' | 'external';
  sizeBytes: number;
  createdAt: string;
}

export function backupsDir(dataDir: string): string {
  return join(dataDir, 'backups');
}

export function tmpDir(dataDir: string): string {
  return join(dataDir, 'tmp');
}

export function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** `gs-YYYYMMDD-HHMMSS[-suffixe].gsbak` (heure UTC). */
export function backupFileName(at: Date, suffix?: string): string {
  if (suffix !== undefined && !/^[a-z]{1,16}$/.test(suffix)) throw new Error('Suffixe invalide');
  const stamp =
    `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}-` +
    `${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}`;
  return `gs-${stamp}${suffix ? `-${suffix}` : ''}.gsbak`;
}

/** Date encodée dans le nom (UTC), ou `null`. */
export function backupNameDate(name: string): Date | null {
  const m = /^gs-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(name);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Nom libre dans `dir` : décale d'une seconde en cas de collision (double clic). */
export function freeBackupName(dir: string, at: Date, suffix?: string): string {
  for (let i = 0; i < 60; i++) {
    const name = backupFileName(new Date(at.getTime() + i * 1000), suffix);
    if (!exists(join(dir, name))) return name;
  }
  throw AppError.of('CONFLICT');
}

function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Fichier de sauvegarde régulier (pas un lien) au nom conforme, ou `null`. */
export function backupFileStat(dir: string, name: string): { size: number; mtime: Date } | null {
  if (!BACKUP_NAME_RE.test(name)) return null;
  try {
    const st = lstatSync(join(dir, name));
    return st.isFile() ? { size: st.size, mtime: st.mtime } : null;
  } catch {
    return null;
  }
}

export function listBackups(dir: string, location: 'local' | 'external'): BackupFileInfo[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: BackupFileInfo[] = [];
  for (const name of names) {
    const st = backupFileStat(dir, name);
    if (!st) continue;
    const createdAt = (backupNameDate(name) ?? st.mtime).toISOString();
    out.push({ name, location, sizeBytes: st.size, createdAt });
  }
  return out.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
}

/** Garde les `keep` plus récentes ; ne supprime QUE des fichiers au motif `gs-*.gsbak`. */
export function rotateBackups(dir: string, keep: number): string[] {
  const deleted: string[] = [];
  for (const file of listBackups(dir, 'local').slice(Math.max(1, keep))) {
    try {
      unlinkSync(join(dir, file.name));
      deleted.push(file.name);
    } catch {
      /* fichier disparu ou verrouillé : retenté à la prochaine rotation */
    }
  }
  return deleted;
}

function isInside(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && rel.split(sep)[0] !== '..');
}

/** Erreur de validation du dossier externe (raison stable, auditée). */
export class ExternalDirError extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.name = 'ExternalDirError';
    this.reason = reason;
  }
}

/** Arborescences système interdites (et tout ce qu'elles contiennent). */
const POSIX_FORBIDDEN_TREES = [
  '/bin',
  '/boot',
  '/dev',
  '/etc',
  '/lib',
  '/lib32',
  '/lib64',
  '/libx32',
  '/proc',
  '/root',
  '/run',
  '/sbin',
  '/snap',
  '/sys',
  '/usr',
  '/var/cache',
  '/var/lib',
  '/var/log',
  '/var/run',
  '/var/spool',
  '/var/db',
  '/System',
  '/Library',
  '/Applications',
  '/private/etc',
  '/private/var/db',
  '/private/var/root',
  '/private/var/cache',
  '/private/var/lib',
  '/private/var/log',
  '/private/var/run',
  '/private/var/spool',
  '/private/var/audit',
  '/cores',
];
/** Dossiers interdits en tant que tels (leurs sous-dossiers restent possibles). */
const POSIX_FORBIDDEN_EXACT = [
  '/',
  '/home',
  '/Users',
  '/var',
  '/private',
  '/private/var',
  '/tmp',
  '/private/tmp',
  '/mnt',
  '/media',
  '/Volumes',
  '/opt',
  '/srv',
];

function windowsForbidden(env: NodeJS.ProcessEnv): { trees: string[]; exact: string[] } {
  const drive = (env.SystemDrive ?? 'C:').replace(/[\\/]+$/, '');
  const trees = [
    env.SystemRoot ?? `${drive}\\Windows`,
    env.ProgramFiles ?? `${drive}\\Program Files`,
    env['ProgramFiles(x86)'] ?? `${drive}\\Program Files (x86)`,
    env.ProgramData ?? `${drive}\\ProgramData`,
  ];
  return { trees, exact: [`${drive}\\`, `${drive}\\Users`] };
}

/** Vrai si `dir` (chemin réel) est un dossier système interdit comme destination. */
export function isForbiddenSystemDir(
  dir: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (platform === 'win32') {
    const p = win32Path.resolve(dir).toLowerCase();
    const { trees, exact } = windowsForbidden(env);
    const norm = (x: string): string => win32Path.resolve(x).toLowerCase();
    return (
      exact.some((e) => norm(e) === p) ||
      trees.some((t) => {
        const rel = win32Path.relative(norm(t), p);
        return rel === '' || (!rel.startsWith('..') && !win32Path.isAbsolute(rel));
      })
    );
  }
  const fold = (x: string): string => (platform === 'darwin' ? x.toLowerCase() : x);
  const p = fold(posixPath.resolve(dir));
  return (
    POSIX_FORBIDDEN_EXACT.some((e) => fold(e) === p) ||
    POSIX_FORBIDDEN_TREES.some((t) => p === fold(t) || p.startsWith(`${fold(t)}/`))
  );
}

const CASE_INSENSITIVE_FS = process.platform === 'win32' || process.platform === 'darwin';

function samePath(a: string, b: string): boolean {
  return CASE_INSENSITIVE_FS ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isInsideAny(children: string[], parents: string[]): boolean {
  const fold = (x: string): string => (CASE_INSENSITIVE_FS ? x.toLowerCase() : x);
  return children.some((c) => parents.some((p) => isInside(fold(c), fold(p))));
}

/**
 * Lien posé par le système à la racine (macOS : `/tmp` → `/private/tmp`, `/var` → `/private/var`,
 * `/etc` → `/private/etc`) : directement sous `/`, appartenant à root, dans une racine non
 * modifiable par d'autres. Tout autre lien est refusé, y compris sous Windows (liens et jonctions ;
 * les noms courts 8.3 ne sont pas des liens).
 */
function isTrustedSystemLink(link: string): boolean {
  if (process.platform === 'win32' || dirname(link) !== '/') return false;
  try {
    const st = lstatSync(link);
    const root = lstatSync('/');
    return st.uid === 0 && root.uid === 0 && (root.mode & 0o022) === 0;
  } catch {
    return false;
  }
}

/** Premier composant de `abs` (absolu, normalisé) qui est un lien non système, ou `null`. */
function untrustedLinkComponent(abs: string): string | null {
  const root = parsePath(abs).root;
  let cur = root;
  for (const part of abs
    .slice(root.length)
    .split(/[\\/]+/)
    .filter(Boolean)) {
    cur = join(cur, part);
    let isLink: boolean;
    try {
      isLink = lstatSync(cur).isSymbolicLink();
    } catch {
      return cur;
    }
    if (isLink && !isTrustedSystemLink(cur)) return cur;
  }
  return null;
}

function systemDirError(): ExternalDirError {
  return new ExternalDirError('SYSTEM_DIR', 'Dossier système refusé : choisissez un dossier dédié');
}

/**
 * Contrôles structurels (RT-04), sans écriture : chemin absolu normalisé, existant, dossier, aucun
 * lien symbolique ni jonction posés par un utilisateur (ni le dossier ni un parent ; seuls les
 * liens système appartenant à root sont tolérés, ex. `/tmp` → `/private/tmp` sous macOS), hors
 * dossiers système, ni dans le répertoire de données ni parent de celui-ci. Les vérifications
 * portent à la fois sur le chemin saisi et sur le chemin réel. Renvoie le chemin réel (normalisé,
 * noms longs sous Windows), qui est celui enregistré et affiché.
 */
export function checkExternalDir(input: string, dataDir: string): string {
  if (input.includes('\0') || !isAbsolute(input)) {
    throw new ExternalDirError('NOT_ABSOLUTE', 'Indiquez un chemin absolu');
  }
  const resolved = resolve(input);
  const trimmed = input.length > 1 ? input.replace(/[\\/]+$/, '') : input;
  if (!samePath(resolved, trimmed) && !samePath(resolved, input)) {
    throw new ExternalDirError('NOT_NORMALIZED', 'Indiquez un chemin sans « . » ni « .. »');
  }
  if (isForbiddenSystemDir(resolved)) throw systemDirError();
  let real: string;
  try {
    real = realpathSync.native(resolved);
  } catch {
    throw new ExternalDirError('NOT_FOUND', 'Dossier introuvable');
  }
  if (isForbiddenSystemDir(real)) throw systemDirError();
  const st = lstatSync(real);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new ExternalDirError('NOT_A_DIRECTORY', 'Ce chemin n’est pas un dossier');
  }
  const dataPaths = [resolve(dataDir)];
  try {
    dataPaths.push(realpathSync.native(dataDir));
  } catch {
    /* répertoire de données pas encore créé */
  }
  const candidates = [resolved, real];
  if (isInsideAny(candidates, dataPaths) || isInsideAny(dataPaths, candidates)) {
    throw new ExternalDirError(
      'DATA_DIR',
      'Choisissez un dossier hors du répertoire de l’application',
    );
  }
  if (untrustedLinkComponent(resolved) !== null || untrustedLinkComponent(real) !== null) {
    throw new ExternalDirError(
      'SYMLINK',
      'Lien symbolique ou raccourci refusé : indiquez le chemin réel du dossier',
    );
  }
  return real;
}

/**
 * Valide le dossier de copie externe à la configuration : contrôles de `checkExternalDir` puis
 * inscriptibilité (fichier sonde au nom généré). Lève `ExternalDirError`.
 */
export function validateExternalDir(input: string, dataDir: string): string {
  const real = checkExternalDir(input, dataDir);
  const probe = join(real, `.gs-probe-${randomBytes(8).toString('hex')}`);
  try {
    closeSync(openSync(probe, 'wx', 0o600));
    unlinkSync(probe);
  } catch {
    throw new ExternalDirError('NOT_WRITABLE', 'Dossier non inscriptible');
  }
  return real;
}

/** Copie atomique (fichier `.part` puis renommage) ; ne remplace jamais un fichier existant. */
export function copyBackupTo(src: string, dir: string, name: string): void {
  // Noms générés par le serveur uniquement (RT-04) : jamais de nom fourni par l'utilisateur.
  if (!BACKUP_NAME_RE.test(name)) throw new Error('Nom de sauvegarde invalide');
  const part = join(dir, `${name}.part`);
  try {
    copyFileSync(src, part, fsConstants.COPYFILE_EXCL);
    if (exists(join(dir, name))) throw new Error('Fichier déjà présent');
    renameSync(part, join(dir, name));
  } catch (err) {
    rmSync(part, { force: true });
    throw err;
  }
}

/** Déplace un fichier (renommage, ou copie + suppression entre volumes). */
export function moveFile(src: string, dest: string): void {
  try {
    renameSync(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
    copyFileSync(src, dest, fsConstants.COPYFILE_EXCL);
    unlinkSync(src);
  }
}
