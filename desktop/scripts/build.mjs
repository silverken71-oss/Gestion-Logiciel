/**
 * Construit l'application de bureau dans `desktop/dist/` (contenu de l'ASAR) :
 *   - processus principal et préchargement (esbuild, CommonJS, `electron` externe) ;
 *   - page de l'assistant (HTML, CSS, script navigateur) ;
 *   - icônes PNG rendues depuis les SVG de `assets/` (+ `build/icon.png` 1024 pour
 *     electron-builder, qui en dérive ICO et ICNS).
 *
 * Constantes de construction (RT3-04, RT3-07) :
 *   - `--test-hooks` : crochets du test de démarrage (`GS_DESKTOP_SMOKE*`) compilés. Sans cette
 *     option (paquets livrés), ils sont ÉLIMINÉS du bundle ;
 *   - exécutable serveur `packaging/sea/dist/gestion-stock(.exe)` copié dans
 *     `build/server/` (source des `extraResources`) et, sous macOS, signé ICI (ad hoc, runtime
 *     renforcé, droits « hérités ») : electron-builder ne le re-signe pas (`signIgnore`), son
 *     contenu final est donc connu. Son SHA-256 est embarqué dans `main.cjs` et vérifié avant
 *     chaque lancement. `--require-server` (`npm run dist`) : échec s'il n'a pas été construit.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { renderIcons } from './icons.mjs';
import { nodeBundleOptions } from './node-bundle.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const DIST = join(ROOT, 'dist');
const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const testHooks = process.argv.includes('--test-hooks');
const exeName = process.platform === 'win32' ? 'gestion-stock.exe' : 'gestion-stock';
const seaExe = join(ROOT, '..', 'packaging', 'sea', 'dist', exeName);
const serverExe = join(ROOT, 'build', 'server', exeName);
if (process.argv.includes('--require-server') && !existsSync(seaExe)) {
  console.error(`Exécutable serveur absent : ${seaExe} (npm run build:sea)`);
  process.exit(1);
}
rmSync(join(ROOT, 'build', 'server'), { recursive: true, force: true });
let serverSha256 = '';
if (existsSync(seaExe)) {
  mkdirSync(join(ROOT, 'build', 'server'), { recursive: true });
  copyFileSync(seaExe, serverExe);
  if (process.platform === 'darwin') {
    execFileSync('codesign', [
      '--force',
      '--sign',
      '-',
      '--options',
      'runtime',
      '--entitlements',
      join(ROOT, 'packaging', 'entitlements.inherit.mac.plist'),
      serverExe,
    ]);
  }
  serverSha256 = createHash('sha256').update(readFileSync(serverExe)).digest('hex');
}

rmSync(DIST, { recursive: true, force: true });
mkdirSync(join(DIST, 'assistant'), { recursive: true });

// Clé publique des mises à jour (ADR 0081) : lignes de commentaire retirées, une clé au plus.
const keyLines = readFileSync(join(ROOT, 'packaging', 'cle-mise-a-jour.pub'), 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l !== '' && !l.startsWith('#'));
if (
  keyLines.length > 1 ||
  (keyLines[0] && !/^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5[A-Za-z0-9+/=]+( .*)?$/.test(keyLines[0]))
) {
  console.error('packaging/cle-mise-a-jour.pub : une seule clé « ssh-ed25519 … » attendue');
  process.exit(1);
}
const updatePublicKey = keyLines[0] ?? '';

const node = nodeBundleOptions({ version, testHooks, serverSha256, updatePublicKey });

await build({ ...node, entryPoints: [join(SRC, 'main.ts')], outfile: join(DIST, 'main.cjs') });
await build({
  ...node,
  entryPoints: [join(SRC, 'preload.ts')],
  outfile: join(DIST, 'preload.cjs'),
});
await build({
  entryPoints: [join(SRC, 'page-assistant', 'assistant.ts')],
  outfile: join(DIST, 'assistant', 'assistant.js'),
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome120',
  legalComments: 'none',
  logLevel: 'warning',
});
for (const file of ['index.html', 'style.css']) {
  copyFileSync(join(SRC, 'page-assistant', file), join(DIST, 'assistant', file));
}

const icon = join(ROOT, 'assets', 'icon.svg');
const template = join(ROOT, 'assets', 'tray-template.svg');
renderIcons([
  { svg: icon, size: 1024, out: join(ROOT, 'build', 'icon.png') },
  { svg: icon, size: 512, out: join(DIST, 'icons', 'icon.png') },
  { svg: icon, size: 32, out: join(DIST, 'icons', 'tray.png') },
  { svg: icon, size: 112, out: join(DIST, 'assistant', 'icon.png') },
  { svg: template, size: 16, out: join(DIST, 'icons', 'trayTemplate.png') },
  { svg: template, size: 32, out: join(DIST, 'icons', 'trayTemplate@2x.png') },
]);
console.log(
  `Application de bureau ${version} construite dans desktop/dist/` +
    `${testHooks ? ' (crochets de test ACTIFS : ne pas distribuer)' : ''}` +
    ` — serveur ${serverSha256 ? `SHA-256 ${serverSha256}` : 'non construit'}` +
    ` — mises à jour ${updatePublicKey ? 'activées' : 'désactivées (aucune clé publique)'}`,
);
