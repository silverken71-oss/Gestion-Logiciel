/**
 * Manifeste des mises à jour (ADR 0081), produit par le workflow Release après la construction
 * des installateurs, puis signé avec `ssh-keygen -Y sign -n gestion-stock-mise-a-jour`.
 *
 *   node desktop/scripts/manifeste-mise-a-jour.mjs --version 0.3.0 --dossier artifacts \
 *     --changelog CHANGELOG.md --sortie mise-a-jour.json
 *
 * Pour chaque plateforme, le fichier attendu (même règle de nommage que
 * `src/update-manifest.ts`, vérifiée par un test) doit exister une seule fois dans le dossier ;
 * sa taille et son SHA-256 sont inscrits. Notes : section de la version dans le CHANGELOG.
 */
import { createHash } from 'node:crypto';
import { createReadStream, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ID = 'fr.gestion-stock.bureau';
const MAX_NOTES = 1200;

/** @param {string} version */
export function expectedAssetNames(version) {
  const base = `GestionStock-Application-${version}`;
  return {
    'win-x64': `${base}-win-x64.exe`,
    'mac-arm64': `${base}-mac-arm64.zip`,
    'mac-x64': `${base}-mac-x64.zip`,
    'linux-x64': `${base}-linux-x86_64.AppImage`,
  };
}

/**
 * Notes courtes : section `## [version]` du CHANGELOG, sans titres ni balisage gras/code.
 * @param {string} changelog
 * @param {string} version
 */
export function releaseNotes(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start < 0) return '';
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('## ')) break;
    if (line.startsWith('### ') || line.trim() === '') continue;
    const clean = line.replace(/\*\*|`/g, '');
    // Ligne de continuation d'une puce : rattachée à la puce précédente.
    if (/^\s/.test(clean) && body.length > 0) body[body.length - 1] += ` ${clean.trim()}`;
    else body.push(clean.trim());
  }
  const text = body.join('\n').trim();
  return text.length > MAX_NOTES ? `${text.slice(0, MAX_NOTES - 1)}…` : text;
}

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : [],
  );
}

/** @param {string} file */
async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * @param {{ version: string, dir: string, notes: string, date: string }} options
 */
export async function buildManifest({ version, dir, notes, date }) {
  if (!/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(version)) {
    throw new Error(`version invalide : ${version}`);
  }
  const files = walk(dir);
  /** @type {Record<string, { nom: string, taille: number, sha256: string }>} */
  const fichiers = {};
  for (const [key, name] of Object.entries(expectedAssetNames(version))) {
    const found = files.filter((f) => f.endsWith(`/${name}`) || f.endsWith(`\\${name}`));
    if (found.length !== 1) throw new Error(`${name} : ${found.length} fichier(s) trouvé(s)`);
    fichiers[key] = { nom: name, taille: statSync(found[0]).size, sha256: await sha256(found[0]) };
  }
  return { format: 1, application: APP_ID, version, date, notes, fichiers };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (/** @type {string} */ name) => {
    const i = process.argv.indexOf(name);
    if (i < 0 || !process.argv[i + 1]) throw new Error(`option ${name} manquante`);
    return process.argv[i + 1];
  };
  const version = arg('--version');
  const manifest = await buildManifest({
    version,
    dir: arg('--dossier'),
    notes: releaseNotes(readFileSync(arg('--changelog'), 'utf8'), version),
    date: new Date().toISOString().slice(0, 10),
  });
  writeFileSync(arg('--sortie'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Manifeste ${version} : ${Object.keys(manifest.fichiers).join(', ')}`);
}
