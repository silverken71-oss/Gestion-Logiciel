/**
 * Construit l'application de bureau dans `desktop/dist/` (contenu de l'ASAR) :
 *   - processus principal et préchargement (esbuild, CommonJS, `electron` externe) ;
 *   - page de l'assistant (HTML, CSS, script navigateur) ;
 *   - icônes PNG rendues depuis les SVG de `assets/` (+ `build/icon.png` 1024 pour
 *     electron-builder, qui en dérive ICO et ICNS).
 */
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { renderIcons } from './icons.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const DIST = join(ROOT, 'dist');
const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

rmSync(DIST, { recursive: true, force: true });
mkdirSync(join(DIST, 'assistant'), { recursive: true });

const node = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  legalComments: 'none',
  logLevel: 'warning',
  define: { 'process.env.GS_DESKTOP_VERSION': JSON.stringify(version) },
};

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
console.log(`Application de bureau ${version} construite dans desktop/dist/`);
