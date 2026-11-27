/**
 * Service de la SPA (§5.7) sans `@fastify/static` : les fichiers sont lus une fois au démarrage
 * dans une table en mémoire (disque `web/dist` ou assets SEA). Branché sur le gestionnaire 404 :
 * hors `/api/`, un GET/HEAD qui ne correspond à aucune route est cherché ici ; une adresse sans
 * extension (route du routeur côté client) reçoit `index.html`. Les en-têtes de sécurité sont
 * posés par le hook `onSend` commun.
 */
import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';

export interface StaticFile {
  body: Buffer;
  type: string;
  cacheControl: string;
  etag: string;
}

/** Recherche d'un chemin d'URL (sans requête) ; `null` si inconnu. */
export type StaticSite = (pathname: string) => StaticFile | null;

const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  webmanifest: 'application/manifest+json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  wasm: 'application/wasm',
  txt: 'text/plain; charset=utf-8',
  crt: 'application/x-x509-ca-cert',
};
const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache';

export function contentTypeOf(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return TYPES[ext] ?? 'application/octet-stream';
}

export function makeStaticFile(
  body: Buffer,
  type: string,
  cacheControl: string = REVALIDATE,
): StaticFile {
  const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`;
  return { body, type, cacheControl, etag };
}

/** Table en mémoire à partir de `(nom relatif, contenu)` ; `assets/*` est immuable (empreinte). */
export function createStaticSite(files: ReadonlyMap<string, Buffer>): StaticSite {
  const table = new Map<string, StaticFile>();
  for (const [name, body] of files) {
    const immutable = name.startsWith('assets/') && !name.endsWith('.html');
    table.set(
      `/${name}`,
      makeStaticFile(body, contentTypeOf(name), immutable ? IMMUTABLE : REVALIDATE),
    );
  }
  const index = table.get('/index.html') ?? null;
  return (pathname) => {
    const exact = table.get(pathname);
    if (exact) return exact;
    if (pathname === '/') return index;
    // Route du routeur côté client (pas d'extension) : on rend la coquille de l'application.
    const last = pathname.slice(pathname.lastIndexOf('/') + 1);
    return last.includes('.') ? null : index;
  };
}

/** Combine plusieurs sources ; la première qui répond l'emporte. */
export function combineSites(...sites: StaticSite[]): StaticSite {
  return (pathname) => {
    for (const site of sites) {
      const file = site(pathname);
      if (file) return file;
    }
    return null;
  };
}

const sites = new WeakMap<FastifyInstance, StaticSite>();

export function setStaticSite(app: FastifyInstance, site: StaticSite): void {
  sites.set(app, site);
}

export function getStaticSite(app: FastifyInstance): StaticSite | undefined {
  return sites.get(app);
}

export function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/');
}
