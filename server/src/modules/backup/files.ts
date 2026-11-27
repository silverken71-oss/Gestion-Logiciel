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
  statSync,
  unlinkSync,
} from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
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

/**
 * Valide le dossier de copie externe : chemin absolu existant, dossier, hors du répertoire de
 * données, inscriptible (fichier sonde). Renvoie le chemin réel.
 */
export function validateExternalDir(input: string, dataDir: string): string {
  const fail = (message: string): never => {
    throw AppError.of('VALIDATION_ERROR', undefined, { fields: { externalDir: message } });
  };
  if (input.includes('\0') || !isAbsolute(input)) fail('Indiquez un chemin absolu');
  let real: string;
  try {
    real = realpathSync(input);
  } catch {
    return fail('Dossier introuvable');
  }
  if (!statSync(real).isDirectory()) fail('Ce chemin n’est pas un dossier');
  let dataReal = dataDir;
  try {
    dataReal = realpathSync(dataDir);
  } catch {
    /* répertoire de données pas encore créé */
  }
  if (isInside(real, dataReal)) fail('Choisissez un dossier hors du répertoire de l’application');
  const probe = join(real, `.gs-probe-${randomBytes(8).toString('hex')}`);
  try {
    closeSync(openSync(probe, 'wx', 0o600));
    unlinkSync(probe);
  } catch {
    fail('Dossier non inscriptible');
  }
  return real;
}

/** Copie atomique (fichier `.part` puis renommage) ; ne remplace jamais un fichier existant. */
export function copyBackupTo(src: string, dir: string, name: string): void {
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
