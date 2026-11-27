/**
 * Service de la SPA (§5.7) sans `@fastify/static` : les fichiers sont lus une fois au démarrage
 * dans une table en mémoire (disque `web/dist` ou assets SEA), avec type, empreinte (`ETag`) et
 * variantes gzip/brotli précalculées. Branché sur le gestionnaire 404 : hors `/api/`, un GET/HEAD
 * qui ne correspond à aucune route est cherché ici ; une adresse sans extension (route du routeur
 * côté client) reçoit `index.html`. Cache : `assets/*` (empreinte) immuable 1 an ; le reste
 * (`index.html`, `sw.js`, `manifest.webmanifest`…) en `no-cache`. Les en-têtes de sécurité sont
 * posés par le hook `onSend` commun.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export interface StaticFile {
  body: Buffer;
  type: string;
  cacheControl: string;
  etag: string;
  /** Variante gzip, si plus petite que l'original. */
  gzip: Buffer | null;
  /** Variante brotli, si plus petite que l'original. */
  br: Buffer | null;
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
const COMPRESSIBLE_TYPES = [
  'text/',
  'application/json',
  'application/manifest+json',
  'image/svg+xml',
  'application/wasm',
];
const MIN_COMPRESS_BYTES = 512;
const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache';

export function contentTypeOf(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return TYPES[ext] ?? 'application/octet-stream';
}

function smaller(variant: Buffer, original: Buffer): Buffer | null {
  return variant.length < original.length ? variant : null;
}

function isCompressible(type: string, size: number): boolean {
  return size >= MIN_COMPRESS_BYTES && COMPRESSIBLE_TYPES.some((t) => type.startsWith(t));
}

export function makeStaticFile(
  body: Buffer,
  type: string,
  cacheControl: string = REVALIDATE,
): StaticFile {
  const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`;
  const compress = isCompressible(type, body.length);
  return {
    body,
    type,
    cacheControl,
    etag,
    gzip: compress ? smaller(gzipSync(body, { level: 9 }), body) : null,
    br: compress
      ? smaller(
          brotliCompressSync(body, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 9 } }),
          body,
        )
      : null,
  };
}

export function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/');
}

/** Décode le chemin ; `null` s'il est mal formé ou suspect (antislash, octet nul). */
function normalizePath(pathname: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (path.includes('\\') || path.includes('\0')) return null;
  return path;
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
    const path = normalizePath(pathname);
    if (path === null) return null;
    const exact = table.get(path);
    if (exact) return exact;
    if (isApiPath(path)) return null;
    if (path === '/') return index;
    // Route du routeur côté client (pas d'extension) : on rend la coquille de l'application.
    const last = path.slice(path.lastIndexOf('/') + 1);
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

function listFiles(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const dirent of readdirSync(dir, { withFileTypes: true })) {
    const rel = posix.join(prefix, dirent.name);
    if (dirent.isDirectory()) out.push(...listFiles(join(dir, dirent.name), rel));
    else if (dirent.isFile()) out.push(rel);
  }
  return out;
}

/** Lit un build sur disque (`web/dist`) ; `null` si le dossier ou `index.html` manque. */
export function loadStaticDir(dir: string): Map<string, Buffer> | null {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return null;
  const files = new Map<string, Buffer>();
  for (const rel of listFiles(dir)) files.set(rel, readFileSync(join(dir, rel)));
  return files.has('index.html') ? files : null;
}

const sites = new WeakMap<FastifyInstance, StaticSite>();

/** Ajoute une source statique à l'application (les sources déjà posées restent prioritaires). */
export function setStaticSite(app: FastifyInstance, site: StaticSite): void {
  const current = sites.get(app);
  sites.set(app, current ? combineSites(current, site) : site);
}

export function getStaticSite(app: FastifyInstance): StaticSite | undefined {
  return sites.get(app);
}

/** Branche la SPA compilée de `dir` ; `false` (rien branché) si ce n'est pas un build valide. */
export function registerStatic(app: FastifyInstance, dir: string): boolean {
  const files = loadStaticDir(dir);
  if (!files) return false;
  setStaticSite(app, createStaticSite(files));
  return true;
}

function pickEncoding(request: FastifyRequest, file: StaticFile): 'br' | 'gzip' | null {
  const accept = String(request.headers['accept-encoding'] ?? '');
  if (file.br && /\bbr\b/.test(accept)) return 'br';
  if (file.gzip && /\bgzip\b/.test(accept)) return 'gzip';
  return null;
}

/** Envoie un fichier statique : ETag/304, compression négociée, HEAD sans corps. */
export function sendStaticFile(
  request: FastifyRequest,
  reply: FastifyReply,
  file: StaticFile,
): void {
  void reply
    .header('etag', file.etag)
    .header('cache-control', file.cacheControl)
    .header('vary', 'Accept-Encoding');
  if (request.headers['if-none-match'] === file.etag) {
    void reply.code(304).send();
    return;
  }
  const encoding = pickEncoding(request, file);
  const body = encoding === 'br' ? file.br : encoding === 'gzip' ? file.gzip : file.body;
  if (encoding) void reply.header('content-encoding', encoding);
  void reply
    .code(200)
    .type(file.type)
    .send(request.method === 'HEAD' ? undefined : body);
}
