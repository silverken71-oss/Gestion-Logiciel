/**
 * Filtres de navigation et de permissions de la fenêtre (checklist « Electron Security »,
 * logique pure, testée). La fenêtre principale n'affiche que l'origine du serveur ; l'assistant
 * n'affiche que ses propres fichiers (`gs-app://assistant`).
 */

export const WIZARD_ORIGIN = 'gs-app://assistant';

function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    // `URL.origin` vaut « null » pour un schéma non standard : reconstruit pour gs-app.
    return u.protocol === 'gs-app:' ? `gs-app://${u.host}` : u.origin;
  } catch {
    return null;
  }
}

export function sameOrigin(url: string, appOrigin: string): boolean {
  const a = originOf(url);
  return a !== null && a !== 'null' && a === originOf(appOrigin);
}

/** `will-navigate` / `will-redirect` : uniquement l'origine de l'application. */
export function isAllowedNavigation(url: string, appOrigin: string): boolean {
  return sameOrigin(url, appOrigin);
}

/**
 * Lien proposable au navigateur du système (`window.open`, `target=_blank` uniquement, jamais une
 * navigation ni une redirection, RT3-09) : HTTPS seulement, sans identifiants, hors origine de
 * l'application (qui ne s'ouvre jamais dans une 2e fenêtre). L'ouverture est ensuite confirmée
 * par l'utilisateur (`security.ts`). Renvoie l'URL normalisée, ou `null` si le lien est ignoré.
 */
export function externalLinkToOpen(url: string, appOrigin: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (sameOrigin(u.href, appOrigin)) return null;
  return u.href;
}

export interface PermissionDetails {
  mediaTypes?: readonly string[];
}

/**
 * Permissions : tout est refusé, sauf pour l'origine de l'application la caméra (scan des codes)
 * — jamais le micro — et l'écriture dans le presse-papiers (copie du code de récupération).
 */
export function isPermissionAllowed(
  permission: string,
  requestingUrl: string,
  appOrigin: string | null,
  details: PermissionDetails = {},
): boolean {
  if (!appOrigin || !sameOrigin(requestingUrl, appOrigin)) return false;
  if (permission === 'media') {
    const types = details.mediaTypes ?? [];
    return types.length > 0 && types.every((t) => t === 'video');
  }
  return permission === 'clipboard-sanitized-write';
}
