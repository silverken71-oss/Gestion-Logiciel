/**
 * Accès aux fichiers embarqués (§1.1). Deux sources, même interface :
 *  - exécutable unique (Node SEA) : `node:sea` `getRawAsset`, liste dans l'asset `manifest.json` ;
 *  - développement / tests : lecture sur disque, aux emplacements du dépôt.
 *
 * Espaces de noms : `assets/…` (mots de passe courants, polices), `migrations/…` (SQL),
 * `web/…` (SPA compilée, `web/dist`).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isSea, getRawAsset } from 'node:sea';
import { fileURLToPath } from 'node:url';
import { join, posix } from 'node:path';

export const MANIFEST_ASSET = 'manifest.json';

const DISK_ROOTS: Readonly<Record<string, () => string>> = {
  assets: () => fileURLToPath(new URL('../assets/', import.meta.url)),
  migrations: () => fileURLToPath(new URL('../db/migrations/', import.meta.url)),
  web: () =>
    process.env.GS_WEB_DIST ?? fileURLToPath(new URL('../../../web/dist/', import.meta.url)),
};

/** Chemin disque d'un asset (jamais hors de sa racine), ou `null`. */
function diskPath(name: string): string | null {
  const parts = name.split('/');
  const root = DISK_ROOTS[parts[0] ?? ''];
  if (!root || parts.length < 2 || parts.some((p) => p === '' || p === '.' || p === '..')) {
    return null;
  }
  return join(root(), ...parts.slice(1));
}

export function runningAsSea(): boolean {
  try {
    return isSea();
  } catch {
    return false;
  }
}

let manifest: readonly string[] | undefined;

function seaManifest(): readonly string[] {
  manifest ??= JSON.parse(Buffer.from(getRawAsset(MANIFEST_ASSET)).toString('utf8')) as string[];
  return manifest;
}

export function readAsset(name: string): Buffer {
  if (runningAsSea()) return Buffer.from(getRawAsset(name));
  const path = diskPath(name);
  if (!path) throw new Error(`Fichier embarqué inconnu : ${name}`);
  return readFileSync(path);
}

export function readAssetText(name: string): string {
  return readAsset(name).toString('utf8');
}

function walk(dir: string, prefix: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = posix.join(prefix, entry.name);
    if (entry.isDirectory()) walk(join(dir, entry.name), rel, out);
    else out.push(rel);
  }
}

/** Noms des assets sous un préfixe (`migrations/`, `web/`), triés. Vide si absent. */
export function listAssets(prefix: string): string[] {
  if (runningAsSea()) return seaManifest().filter((n) => n.startsWith(prefix));
  const space = prefix.split('/', 1)[0] ?? '';
  const root = DISK_ROOTS[space];
  if (!root || !existsSync(root())) return [];
  const out: string[] = [];
  walk(root(), space, out);
  return out.filter((n) => n.startsWith(prefix)).sort();
}
