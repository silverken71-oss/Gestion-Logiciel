/**
 * Service de la SPA compilée (`web/dist`) sans plugin : table en mémoire construite au démarrage
 * (contenu, type, empreinte, variantes gzip/brotli), repli sur `index.html` pour les routes de la
 * SPA, `ETag` + `Cache-Control` (fichiers à empreinte : 1 an, immuables ; le reste : revalidation).
 * Route d'infrastructure sans donnée ni session : seule exception au registre des routes.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, posix } from 'node:path';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../errors.js';
import { INFRASTRUCTURE_ROUTE } from './register-route.js';

const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};
const COMPRESSIBLE = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.webmanifest',
  '.svg',
  '.wasm',
  '.txt',
]);
const MIN_COMPRESS_BYTES = 512;
const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache';

export interface StaticEntry {
  type: string;
  etag: string;
  cacheControl: string;
  identity: Buffer;
  gzip: Buffer | null;
  br: Buffer | null;
}

export type StaticTable = ReadonlyMap<string, StaticEntry>;

function listFiles(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const dirent of readdirSync(dir, { withFileTypes: true })) {
    const rel = posix.join(prefix, dirent.name);
    if (dirent.isDirectory()) out.push(...listFiles(join(dir, dirent.name), rel));
    else if (dirent.isFile()) out.push(rel);
  }
  return out;
}

function smaller(variant: Buffer, original: Buffer): Buffer | null {
  return variant.length < original.length ? variant : null;
}

/** Lit `dir` une fois et prépare chaque fichier ; `null` si le dossier ou `index.html` manque. */
export function buildStaticTable(dir: string): StaticTable | null {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return null;
  const table = new Map<string, StaticEntry>();
  for (const rel of listFiles(dir)) {
    const identity = readFileSync(join(dir, rel));
    const ext = extname(rel).toLowerCase();
    const compress = COMPRESSIBLE.has(ext) && identity.length >= MIN_COMPRESS_BYTES;
    table.set(`/${rel}`, {
      type: MIME[ext] ?? 'application/octet-stream',
      etag: `"${createHash('sha256').update(identity).digest('base64url').slice(0, 22)}"`,
      cacheControl: rel.startsWith('assets/') ? IMMUTABLE : REVALIDATE,
      identity,
      gzip: compress ? smaller(gzipSync(identity, { level: 9 }), identity) : null,
      br: compress
        ? smaller(
            brotliCompressSync(identity, {
              params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 9 },
            }),
            identity,
          )
        : null,
    });
  }
  return table.has('/index.html') ? table : null;
}

/** Entrée à servir pour un chemin : fichier exact, sinon `index.html` pour une route de la SPA. */
export function resolveStatic(table: StaticTable, pathname: string): StaticEntry | null {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (path.includes('\\') || path.includes('\0')) return null;
  const exact = table.get(path);
  if (exact) return exact;
  // Route SPA : pas d'extension de fichier, hors API.
  if (path.startsWith('/api/') || extname(path) !== '') return null;
  return table.get('/index.html') ?? null;
}

function pickEncoding(request: FastifyRequest, entry: StaticEntry): 'br' | 'gzip' | null {
  const accept = String(request.headers['accept-encoding'] ?? '');
  if (entry.br && /\bbr\b/.test(accept)) return 'br';
  if (entry.gzip && /\bgzip\b/.test(accept)) return 'gzip';
  return null;
}

function send(request: FastifyRequest, reply: FastifyReply, entry: StaticEntry): FastifyReply {
  void reply
    .header('etag', entry.etag)
    .header('cache-control', entry.cacheControl)
    .header('vary', 'Accept-Encoding');
  if (request.headers['if-none-match'] === entry.etag) return reply.code(304).send();
  const encoding = pickEncoding(request, entry);
  const body = encoding === 'br' ? entry.br! : encoding === 'gzip' ? entry.gzip! : entry.identity;
  if (encoding) void reply.header('content-encoding', encoding);
  void reply.type(entry.type);
  return reply.send(request.method === 'HEAD' ? undefined : body);
}

/** Enregistre la SPA ; renvoie `false` (sans route) si `dir` n'est pas un build valide. */
export function registerStatic(app: FastifyInstance, dir: string): boolean {
  const table = buildStaticTable(dir);
  if (!table) return false;
  const handler = (request: FastifyRequest, reply: FastifyReply): FastifyReply => {
    const entry = resolveStatic(table, request.url.split('?', 1)[0] ?? '/');
    if (!entry) {
      return reply
        .code(404)
        .type('application/json; charset=utf-8')
        .send(AppError.of('NOT_FOUND').toBody());
    }
    return send(request, reply, entry);
  };
  for (const url of ['/', '/*']) {
    app.route({
      method: ['GET', 'HEAD'],
      url,
      config: { [INFRASTRUCTURE_ROUTE]: true },
      handler,
    });
  }
  return true;
}
