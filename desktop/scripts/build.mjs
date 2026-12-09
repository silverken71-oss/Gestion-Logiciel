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
 *   - SHA-256 de l'exécutable serveur `packaging/sea/dist/gestion-stock(.exe)` embarqué dans
 *     `main.cjs` (vérifié avant chaque lancement). `--require-server` (`npm run dist`) : échec
 *     s'il n'a pas été construit.
 */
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
const serverExe = join(
  ROOT,
  '..',
  'packaging',
  'sea',
  'dist',
  process.platform === 'win32' ? 'gestion-stock.exe' : 'gestion-stock',
);
if (process.argv.includes('--require-server') && !existsSync(serverExe)) {
  console.error(`Exécutable serveur absent : ${serverExe} (npm run build:sea)`);
  process.exit(1);
}
const serverSha256 = existsSync(serverExe)
  ? createHash('sha256').update(readFileSync(serverExe)).digest('hex')
  : '';

rmSync(DIST, { recursive: true, force: true });
mkdirSync(join(DIST, 'assistant'), { recursive: true });

const node = nodeBundleOptions({ version, testHooks, serverSha256 });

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
    ` — serveur ${serverSha256 ? `SHA-256 ${serverSha256}` : 'non construit'}`,
);
