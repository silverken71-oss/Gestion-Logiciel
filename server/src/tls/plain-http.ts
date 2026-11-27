/**
 * Écoute HTTP en clair (port 8080, §5.9) :
 *  - source ET nom d'hôte de boucle locale (`localhost`) : l'application complète (la caméra et le
 *    service worker exigent un contexte sécurisé, `localhost` en est un) ;
 *  - sinon : uniquement la page et le fichier de la CA, et une redirection 308 vers HTTPS pour les
 *    GET/HEAD. Rien d'autre ne transite jamais en clair sur le réseau (RT-02).
 * Les gardes d'IP (403) et d'hôte (421) s'appliquent avant tout, y compris à la redirection
 * (pas de redirection ouverte : l'hôte doit être un nom du certificat).
 */
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { isIPv6 } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { hostnameOf } from '../http/host-guard.js';
import { isLoopback, isPrivateAddress } from '../http/ip-guard.js';
import type { StaticSite } from '../http/static.js';

export interface PlainHttpOptions {
  /** Application complète, réservée à la boucle locale. */
  app: FastifyInstance;
  hostAllowed: (host: string | undefined) => boolean;
  /** Port HTTPS effectif (connu après l'écoute). */
  httpsPort: () => number;
  /** Fichiers de la CA (`/ca.crt`, page d'aide). */
  caSite: StaticSite;
  allowPublic: boolean;
}

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '::1']);
const HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy':
    "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

function reply(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  headers: Record<string, string>,
  body: string | Buffer = '',
): void {
  const payload = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  res.writeHead(status, {
    ...HEADERS,
    'content-length': String(payload.length),
    ...headers,
  });
  res.end(req.method === 'HEAD' ? undefined : payload);
}

function text(req: IncomingMessage, res: ServerResponse, status: number, message: string): void {
  reply(req, res, status, { 'content-type': 'text/plain; charset=utf-8' }, `${message}\n`);
}

export function createPlainHttpHandler(options: PlainHttpOptions): RequestListener {
  return (req, res) => {
    const remote = req.socket.remoteAddress ?? '';
    if (!options.allowPublic && !isPrivateAddress(remote)) {
      text(req, res, 403, 'Accès refusé : réseau non autorisé.');
      return;
    }
    const host = hostnameOf(req.headers.host);
    if (host === null || !options.hostAllowed(req.headers.host)) {
      text(req, res, 421, 'Adresse non reconnue.');
      return;
    }
    if (isLoopback(remote) && LOOPBACK_NAMES.has(host)) {
      options.app.routing(req, res);
      return;
    }

    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      text(req, res, 405, 'Utilisez la version sécurisée (https).');
      return;
    }
    const url = req.url ?? '/';
    const pathname = url.split('?', 1)[0] ?? '/';
    const file = options.caSite(pathname);
    if (file) {
      const headers: Record<string, string> = {
        'content-type': file.type,
        'cache-control': file.cacheControl,
        etag: file.etag,
      };
      if (pathname.endsWith('.crt')) {
        headers['content-disposition'] = 'attachment; filename="gestion-stock-ca.crt"';
      }
      reply(req, res, 200, headers, file.body);
      return;
    }
    const target = /^\/(?!\/)[\x21-\x7e]*$/.test(url) ? url : '/';
    const authority = isIPv6(host) ? `[${host}]` : host;
    reply(
      req,
      res,
      308,
      { location: `https://${authority}:${options.httpsPort()}${target}` },
      'Redirection vers la version sécurisée.\n',
    );
  };
}
