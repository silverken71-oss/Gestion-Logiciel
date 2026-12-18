/**
 * Réglages des mises à jour (ADR 0081), à côté de `configuration-bureau.json` dans le dossier de
 * configuration de l'application : recherche automatique (activée par défaut, décision du
 * client) et version ignorée. Fichier séparé : il survit à « Changer de mode… », qui efface la
 * configuration du rôle du poste. Relu et revalidé à chaque lecture (logique pure, testée).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseVersion } from './update-manifest.js';

export const UPDATE_PREFS_FILE = 'preferences-mise-a-jour.json';

export interface UpdatePrefs {
  version: 1;
  automatique: boolean;
  versionIgnoree: string | null;
}

export const DEFAULT_UPDATE_PREFS: UpdatePrefs = {
  version: 1,
  automatique: true,
  versionIgnoree: null,
};

export function parseUpdatePrefs(raw: unknown): UpdatePrefs {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return DEFAULT_UPDATE_PREFS;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1) return DEFAULT_UPDATE_PREFS;
  const ignoree =
    typeof r.versionIgnoree === 'string' && parseVersion(r.versionIgnoree)
      ? r.versionIgnoree
      : null;
  return { version: 1, automatique: r.automatique !== false, versionIgnoree: ignoree };
}

export function loadUpdatePrefs(dir: string): UpdatePrefs {
  try {
    return parseUpdatePrefs(JSON.parse(readFileSync(join(dir, UPDATE_PREFS_FILE), 'utf8')));
  } catch {
    return DEFAULT_UPDATE_PREFS;
  }
}

export function saveUpdatePrefs(dir: string, prefs: UpdatePrefs): void {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, UPDATE_PREFS_FILE);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(prefs, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}
