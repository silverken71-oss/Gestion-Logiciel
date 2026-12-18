/**
 * Installation d'une mise à jour téléchargée et vérifiée (ADR 0081). Aucune dépendance
 * Electron : les fonctions reçoivent chemins et identifiants ; logique de chemins pure, testée.
 *
 * Principe commun : le fichier est revérifié (taille + SHA-256 du manifeste signé) juste avant
 * d'être utilisé ; aucun shell ne reçoit de donnée venant du réseau (`execFile`/`spawn` avec
 * tableau d'arguments ; le script macOS reçoit ses chemins en arguments positionnels) ; les
 * données de l'utilisateur ne sont jamais touchées.
 *
 *  - Windows : installateur NSIS par utilisateur lancé en silencieux (`/S`), marqué mise à jour
 *    (`--updated` : le désinstalleur garde l'entrée de lancement), relance par l'installateur
 *    (`--force-run`, l'application reçoit `--updated`).
 *  - macOS : zip extrait par `ditto`, paquet contrôlé (signature cohérente, identifiant, version),
 *    copié à côté du paquet en place, puis échangé par un script détaché après la sortie de
 *    l'application (sauvegarde, restauration en cas d'échec, relance par `open`).
 *  - Linux : nouvelle AppImage copiée à côté de l'ancienne puis renommée par-dessus.
 */
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { APP_ID } from './update-manifest.js';

const run = promisify(execFile);

export const WORK_DIR_NAME = 'mises-a-jour';
/** Nom du paquet macOS dans le zip publié (`executableName`). */
export const MAC_BUNDLE_NAME = 'GestionStock.app';
export const WINDOWS_INSTALLER_ARGS: readonly string[] = ['--updated', '/S', '--force-run'];
const STAGED_PREFIX = '.GestionStock-mise-a-jour-';
const BACKUP_PREFIX = '.GestionStock-ancien-';

export class InstallUnavailable extends Error {}

// ---------------------------------------------------------------- fichiers de travail

/** Dossier de travail neuf (0700) sous `<userData>/mises-a-jour`. */
export function createWorkDir(userData: string): string {
  const parent = join(userData, WORK_DIR_NAME);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  chmodSync(parent, 0o700);
  return mkdtempSync(join(parent, 'maj-'));
}

/** Supprime les restes d'une mise à jour précédente (au démarrage, aucune n'est en cours). */
export function cleanWorkDirs(userData: string): void {
  const parent = join(userData, WORK_DIR_NAME);
  if (!existsSync(parent)) return;
  for (const entry of readdirSync(parent)) {
    try {
      rmSync(join(parent, entry), { recursive: true, force: true });
    } catch {
      // Windows : l'installateur précédent peut encore être ouvert ; nettoyé la fois suivante.
    }
  }
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Contrôle final juste avant usage (TOCTOU) : fichier ordinaire, taille et SHA-256 attendus. */
export async function verifyFile(file: string, size: number, sha256: string): Promise<void> {
  const st = lstatSync(file);
  if (!st.isFile() || st.size !== size) throw new Error('fichier téléchargé modifié');
  if ((await sha256File(file)) !== sha256) throw new Error('fichier téléchargé modifié');
}

// ---------------------------------------------------------------- chemins (pur)

/**
 * Paquet `.app` en cours d'exécution, dérivé de `app.getPath('exe')`
 * (`…/X.app/Contents/MacOS/Exécutable`), ou `null` si la forme est inattendue.
 */
export function macBundleFromExe(exe: string): string | null {
  if (!isAbsolute(exe)) return null;
  const parts = exe.split('/');
  if (parts.length < 5) return null;
  const [app, contents, macos] = parts.slice(-4, -1);
  if (contents !== 'Contents' || macos !== 'MacOS' || !app?.endsWith('.app') || app === '.app') {
    return null;
  }
  return parts.slice(0, -3).join('/');
}

/** macOS « App Translocation » (application lancée sans avoir été déplacée) ou image disque. */
export function isTransientMacLocation(bundle: string): boolean {
  return bundle.includes('/AppTranslocation/') || bundle.startsWith('/Volumes/');
}

/** AppImage désignée par `$APPIMAGE` : chemin absolu d'un fichier `.AppImage`, ou `null`. */
export function appImageTarget(value: string | undefined): string | null {
  if (!value || !isAbsolute(value) || /[\0\n\r]/.test(value)) return null;
  return value.endsWith('.AppImage') ? value : null;
}

function writableDir(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK);
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function randomSuffix(): string {
  return randomBytes(6).toString('hex');
}

// ---------------------------------------------------------------- installation préparée

/** Action finale, exécutée à la sortie de l'application (`will-quit`), serveur déjà arrêté. */
export interface PreparedInstall {
  launch(): Promise<void>;
}

export interface PrepareContext {
  platform: NodeJS.Platform;
  file: string;
  version: string;
  size: number;
  sha256: string;
  workDir: string;
  exePath: string;
  pid: number;
  env: NodeJS.ProcessEnv;
  /** Linux : relance de l'AppImage à la sortie (`app.relaunch`). */
  relaunch: (execPath: string) => void;
}

export async function prepareInstall(ctx: PrepareContext): Promise<PreparedInstall> {
  await verifyFile(ctx.file, ctx.size, ctx.sha256);
  switch (ctx.platform) {
    case 'win32':
      return prepareWindows(ctx);
    case 'darwin':
      return prepareMac(ctx);
    case 'linux':
      return prepareLinux(ctx);
    default:
      throw new InstallUnavailable('système non pris en charge');
  }
}

function prepareWindows(ctx: PrepareContext): PreparedInstall {
  return {
    async launch() {
      await verifyFile(ctx.file, ctx.size, ctx.sha256);
      const child = spawn(ctx.file, [...WINDOWS_INSTALLER_ARGS], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.unref();
    },
  };
}

/** CDHash (empreinte du répertoire de code) lu dans la sortie de `codesign -d --verbose=3`. */
export function parseCdHash(codesignOutput: string): string | null {
  return /^CDHash=([0-9a-f]{40,64})$/m.exec(codesignOutput)?.[1] ?? null;
}

/**
 * Contrôle d'un paquet macOS : signature cohérente (`--deep --strict`), identifiant et version
 * attendus. Renvoie le CDHash. Avec une signature ad hoc, ce contrôle ne prouve PAS l'origine :
 * l'authenticité vient du SHA-256 du zip (manifeste signé) ; le CDHash du paquet extrait de ce
 * zip est ensuite exigé de la copie installée (`expectedCdHash`), qui couvre Info.plist, les
 * ressources scellées et le code imbriqué.
 */
export async function checkMacBundle(
  bundle: string,
  version: string,
  expectedCdHash?: string,
): Promise<string> {
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
  const { stdout, stderr } = await run('/usr/bin/codesign', ['-d', '--verbose=3', bundle]);
  const info = `${stdout}\n${stderr}`;
  if (!new RegExp(`^Identifier=${APP_ID.replace(/\./g, '\\.')}$`, 'm').test(info)) {
    throw new Error('identifiant du paquet inattendu');
  }
  const cdHash = parseCdHash(info);
  if (!cdHash) throw new Error('empreinte de signature (CDHash) illisible');
  if (expectedCdHash !== undefined && cdHash !== expectedCdHash) {
    throw new Error('paquet copié différent du paquet vérifié');
  }
  const plist = join(bundle, 'Contents', 'Info.plist');
  const read = async (key: string): Promise<string> =>
    (await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])).stdout.trim();
  if ((await read('CFBundleIdentifier')) !== APP_ID) throw new Error('identifiant inattendu');
  if ((await read('CFBundleShortVersionString')) !== version) throw new Error('version inattendue');
  return cdHash;
}

/**
 * Script d'échange du paquet macOS. Chemins reçus en ARGUMENTS ($1…$5), jamais insérés dans le
 * texte. Attend la fin de l'application (2 min au plus), met l'ancien paquet de côté (même
 * dossier : renommage atomique), installe le nouveau, restaure l'ancien en cas d'échec, relance.
 */
export const MAC_SWAP_SCRIPT = `#!/bin/sh
# Mise à jour de Gestion du stock (ADR 0081) : $1 pid, $2 paquet en place, $3 nouveau paquet,
# $4 sauvegarde, $5 dossier de travail.
pid="$1"; cible="$2"; nouveau="$3"; ancien="$4"; travail="$5"
i=0
while kill -0 "$pid" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt 600 ]; then rm -rf "$nouveau"; exit 1; fi
  sleep 0.2
done
if ! mv "$cible" "$ancien"; then rm -rf "$nouveau"; open "$cible"; exit 1; fi
if mv "$nouveau" "$cible"; then
  rm -rf "$ancien"
else
  mv "$ancien" "$cible"
fi
open "$cible"
rm -rf "$travail"
`;

async function prepareMac(ctx: PrepareContext): Promise<PreparedInstall> {
  const target = macBundleFromExe(ctx.exePath);
  if (!target || isTransientMacLocation(target)) {
    throw new InstallUnavailable(
      'l’application n’est pas dans le dossier Applications (glissez-la dans Applications)',
    );
  }
  const parent = dirname(target);
  if (!writableDir(parent)) throw new InstallUnavailable(`dossier non modifiable : ${parent}`);
  const extractDir = join(ctx.workDir, 'extrait');
  mkdirSync(extractDir, { mode: 0o700 });
  await run('/usr/bin/ditto', ['-x', '-k', ctx.file, extractDir]);
  const extracted = join(extractDir, MAC_BUNDLE_NAME);
  if (!existsSync(extracted) || !lstatSync(extracted).isDirectory()) {
    throw new Error(`${MAC_BUNDLE_NAME} absent de l’archive`);
  }
  const cdHash = await checkMacBundle(extracted, ctx.version);
  const staged = join(parent, `${STAGED_PREFIX}${randomSuffix()}.app`);
  const backup = join(parent, `${BACKUP_PREFIX}${randomSuffix()}.app`);
  try {
    await run('/usr/bin/ditto', [extracted, staged]);
    await checkMacBundle(staged, ctx.version, cdHash); // la copie réellement installée
  } catch (err) {
    rmSync(staged, { recursive: true, force: true });
    throw err;
  }
  rmSync(extractDir, { recursive: true, force: true });
  const script = join(ctx.workDir, 'echanger.sh');
  writeFileSync(script, MAC_SWAP_SCRIPT, { mode: 0o700, flag: 'wx' });
  return {
    async launch() {
      await checkMacBundle(staged, ctx.version, cdHash); // juste avant l'échange (TOCTOU)
      const child = spawn(
        '/bin/sh',
        [script, String(ctx.pid), target, staged, backup, ctx.workDir],
        { detached: true, stdio: 'ignore' },
      );
      child.unref();
    },
  };
}

/** Restes d'un échange macOS interrompu à côté du paquet en place (noms à préfixe fixe). */
export function cleanMacLeftovers(exePath: string): void {
  const target = macBundleFromExe(exePath);
  if (!target || isTransientMacLocation(target)) return;
  const parent = dirname(target);
  let entries: string[];
  try {
    entries = readdirSync(parent);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (/^\.GestionStock-(mise-a-jour|ancien)-[0-9a-f]{12}\.app$/.test(entry)) {
      rmSync(join(parent, entry), { recursive: true, force: true });
    }
  }
}

function prepareLinux(ctx: PrepareContext): PreparedInstall {
  const target = appImageTarget(ctx.env.APPIMAGE);
  if (!target || !existsSync(target) || !lstatSync(target).isFile()) {
    throw new InstallUnavailable('application lancée hors AppImage');
  }
  const dir = dirname(target);
  if (!writableDir(dir)) throw new InstallUnavailable(`dossier non modifiable : ${dir}`);
  const staged = `${dir}${sep}.${basename(target)}.mise-a-jour-${randomSuffix()}`;
  copyFileSync(ctx.file, staged, constants.COPYFILE_EXCL);
  chmodSync(staged, 0o755);
  return {
    async launch() {
      try {
        await verifyFile(staged, ctx.size, ctx.sha256);
        renameSync(staged, target); // même dossier : remplacement atomique
      } catch (err) {
        rmSync(staged, { force: true });
        throw err;
      }
      ctx.relaunch(target);
    },
  };
}
