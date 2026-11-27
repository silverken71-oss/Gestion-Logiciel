/**
 * Zéro natif (§1.1) : échoue si une dépendance de PRODUCTION contient `binding.gyp`, un fichier
 * `*.node` ou un script d'installation (`preinstall`/`install`/`postinstall`). Les outils de
 * développement (esbuild, vite…) sont ignorés : ils ne sont pas livrés. Utilisé par la CI.
 * Prérequis : `npm ci` (lit package-lock.json et node_modules).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'];

function nativeFiles(dir, depth = 0) {
  const found = [];
  if (depth > 6) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    if (entry.isDirectory()) found.push(...nativeFiles(join(dir, entry.name), depth + 1));
    else if (entry.name === 'binding.gyp' || entry.name.endsWith('.node')) {
      found.push(join(dir, entry.name));
    }
  }
  return found;
}

export function checkNoNative(root = ROOT) {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const problems = [];
  let checked = 0;
  for (const [path, info] of Object.entries(lock.packages ?? {})) {
    // Racine, espaces de travail (liens) et outils de développement : hors livraison.
    if (path === '' || info.link || info.dev || info.devOptional) continue;
    if (!path.includes('node_modules/')) continue;
    const dir = join(root, path);
    if (!existsSync(dir)) continue;
    checked += 1;
    if (info.hasInstallScript) problems.push(`${path} : script d'installation (lockfile)`);
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      for (const s of INSTALL_SCRIPTS) {
        if (pkg.scripts?.[s]) problems.push(`${path} : scripts.${s}`);
      }
    } catch {
      /* package.json illisible : le fichier natif éventuel est détecté ci-dessous */
    }
    for (const file of nativeFiles(dir)) problems.push(`${path} : ${file.slice(root.length + 1)}`);
  }
  return { checked, problems };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { checked, problems } = checkNoNative();
  if (problems.length > 0) {
    console.error('Dépendances de production non conformes (zéro natif) :');
    for (const p of problems) console.error(`  - ${p}`);
    process.exitCode = 1;
  } else {
    console.log(`Zéro natif : ${checked} dépendances de production vérifiées.`);
  }
}
