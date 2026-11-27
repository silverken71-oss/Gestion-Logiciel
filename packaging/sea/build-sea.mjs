/**
 * Construit l'exécutable unique (Node SEA, §1.1) pour la plateforme courante :
 *   1. esbuild : serveur + dépendances JavaScript pures en UN fichier CommonJS ;
 *   2. assets SEA : SPA compilée (web/dist), polices, liste des mots de passe, migrations SQL,
 *      plus `manifest.json` (liste des assets, lue par `runtime/assets.ts`) ;
 *   3. blob (`node --experimental-sea-config`) injecté dans une copie de `node` ;
 *   4. (--blob-only s'arrête après le blob, sans injection) vérification : l'exécutable démarre et répond (désactivable avec --no-verify).
 *
 * Sortie : packaging/sea/dist/gestion-stock[.exe]. Prérequis : `npm ci`, `npm run build -w web`.
 * L'injection utilise `postject` (outil officiel de la documentation Node SEA), téléchargé au
 * moment du build avec une version épinglée ; il n'est pas une dépendance du projet. Node >= 25.5
 * sait injecter lui-même (`--build-sea`), sans postject.
 */
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { bundleOptions } from './bundle.mjs';
import { verifyExecutable } from './verify-sea.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const BUILD = join(HERE, 'build');
const OUT = join(HERE, 'dist');
const POSTJECT = 'postject@1.0.0-alpha.6';
const SENTINEL = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const exeName = isWin ? 'gestion-stock.exe' : 'gestion-stock';

function listFiles(dir, prefix) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = posix.join(prefix, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(join(dir, entry.name), rel));
    else out.push([rel, join(dir, entry.name)]);
  }
  return out;
}

/** Table asset -> fichier source. */
function collectAssets() {
  const web = join(ROOT, 'web', 'dist');
  if (!existsSync(join(web, 'index.html'))) {
    throw new Error('web/dist introuvable : lancez d’abord `npm run build -w web`.');
  }
  const serverSrc = join(ROOT, 'server', 'src');
  const entries = [
    ...listFiles(join(serverSrc, 'assets'), 'assets'),
    ...listFiles(join(serverSrc, 'db', 'migrations'), 'migrations').filter(([k]) =>
      k.endsWith('.sql'),
    ),
    ...listFiles(web, 'web'),
  ].sort(([a], [b]) => a.localeCompare(b));
  return new Map(entries);
}

async function bundle(version) {
  await build(bundleOptions({ version, outfile: join(BUILD, 'gestion-stock.cjs') }));
}

function run(cmd, args, options = {}) {
  execFileSync(cmd, args, { stdio: 'inherit', shell: isWin, ...options });
}

function inject(exe, blob) {
  if (isMac) run('codesign', ['--remove-signature', exe]);
  const args = [
    '--yes',
    `--package=${POSTJECT}`,
    '--',
    'postject',
    exe,
    'NODE_SEA_BLOB',
    blob,
    '--sentinel-fuse',
    SENTINEL,
    ...(isMac ? ['--macho-segment-name', 'NODE_SEA'] : []),
  ];
  // Hors du dépôt : le .npmrc du projet ne s'applique pas et npm ne cherche pas de workspace.
  run('npm', ['exec', ...args], { cwd: BUILD });
  // macOS exige une signature ; ad hoc ici, la signature d'éditeur est reportée (voir guide).
  if (isMac) run('codesign', ['--sign', '-', exe]);
}

async function main() {
  const verify = !process.argv.includes('--no-verify');
  const version = JSON.parse(readFileSync(join(ROOT, 'server', 'package.json'), 'utf8')).version;
  rmSync(BUILD, { recursive: true, force: true });
  mkdirSync(BUILD, { recursive: true });
  mkdirSync(OUT, { recursive: true });

  await bundle(version);

  const assets = collectAssets();
  const manifestFile = join(BUILD, 'manifest.json');
  writeFileSync(manifestFile, JSON.stringify([...assets.keys()]));
  const config = JSON.parse(readFileSync(join(HERE, 'sea-config.json'), 'utf8'));
  config.main = join(BUILD, 'gestion-stock.cjs');
  config.output = join(BUILD, 'sea-prep.blob');
  config.assets = { 'manifest.json': manifestFile, ...Object.fromEntries(assets) };
  const generated = join(BUILD, 'sea-config.generated.json');
  writeFileSync(generated, JSON.stringify(config, null, 2));
  console.log(`${assets.size} fichiers embarqués ; version ${version}`);

  run(process.execPath, ['--experimental-sea-config', generated]);
  if (process.argv.includes('--blob-only')) {
    console.log(`Blob SEA : ${relative(process.cwd(), config.output)}`);
    return;
  }

  const exe = join(OUT, exeName);
  rmSync(exe, { force: true });
  copyFileSync(process.execPath, exe);
  if (!isWin) chmodSync(exe, 0o755);

  inject(exe, config.output);
  console.log(`Exécutable : ${relative(process.cwd(), exe).split(sep).join('/')}`);

  if (verify) await verifyExecutable(exe);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
