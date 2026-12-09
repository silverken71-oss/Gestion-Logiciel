/**
 * Requêtes réseau du processus principal (node:http/https, sans dépendance) : récupération de la
 * CA du poste principal, contrôle HTTPS avec la CA épinglée, attente du serveur local, recherche
 * sur le réseau. Réponses bornées en taille et en durée.
 */
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import type { ServerAddress } from './address.js';
import { MAX_CA_PEM_BYTES, parseCaPem, type CaResult } from './pinning.js';

interface Reply {
  status: number;
  body: string;
}

interface GetOptions {
  host: string;
  port: number;
  path: string;
  timeoutMs: number;
  maxBytes: number;
  tls?: { ca: string };
}

function get(options: GetOptions): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const common = {
      host: options.host,
      port: options.port,
      path: options.path,
      method: 'GET',
      agent: false as const,
      headers: { host: `${options.host}:${options.port}`, accept: '*/*' },
    };
    const onResponse = (res: IncomingMessage): void => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > options.maxBytes) req.destroy(new Error('réponse trop volumineuse'));
        else chunks.push(c);
      });
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
      );
      res.on('error', reject);
    };
    const req = options.tls
      ? httpsRequest(
          {
            ...common,
            ca: options.tls.ca,
            rejectUnauthorized: true,
            ...(isIP(options.host) ? {} : { servername: options.host }),
          },
          onResponse,
        )
      : httpRequest(common, onResponse);
    req.setTimeout(options.timeoutMs, () => req.destroy(new Error('délai dépassé')));
    req.on('error', reject);
    req.end();
  });
}

/** Télécharge et valide `/ca.crt` du poste principal (HTTP, réseau local). */
export async function fetchCa(address: ServerAddress, timeoutMs = 5000): Promise<CaResult> {
  try {
    const reply = await get({
      host: address.host,
      port: address.caPort,
      path: '/ca.crt',
      timeoutMs,
      maxBytes: MAX_CA_PEM_BYTES,
    });
    if (reply.status !== 200) {
      return {
        ok: false,
        error: `Le poste a répondu, mais sans certificat (code ${reply.status}).`,
      };
    }
    return parseCaPem(reply.body);
  } catch {
    return {
      ok: false,
      error:
        'Poste injoignable. Vérifiez l’adresse, que l’application est ouverte sur le poste principal et que les deux postes sont sur le même réseau.',
    };
  }
}

/** Contrôle qu'une connexion HTTPS au poste principal réussit avec la CA épinglée. */
export async function checkHttps(address: ServerAddress, caPem: string): Promise<boolean> {
  try {
    const reply = await get({
      host: address.host,
      port: address.httpsPort,
      path: '/api/v1/health',
      timeoutMs: 5000,
      maxBytes: 64 * 1024,
      tls: { ca: caPem },
    });
    return reply.status === 200;
  } catch {
    return false;
  }
}

/** Le serveur local (boucle locale) répond-il ? */
export async function localHealthy(port: number, timeoutMs = 1500): Promise<boolean> {
  try {
    const reply = await get({
      host: '127.0.0.1',
      port,
      path: '/api/v1/health',
      timeoutMs,
      maxBytes: 64 * 1024,
    });
    return reply.status === 200;
  } catch {
    return false;
  }
}

/** Un serveur Gestion du stock écoute-t-il à cette adresse (page de la CA) ? */
export async function probeCa(host: string, port: number, timeoutMs = 800): Promise<boolean> {
  try {
    const reply = await get({ host, port, path: '/ca.crt', timeoutMs, maxBytes: MAX_CA_PEM_BYTES });
    return reply.status === 200 && reply.body.includes('BEGIN CERTIFICATE');
  } catch {
    return false;
  }
}

/** Interroge les candidates par lots (concurrence bornée). */
export async function discover(
  hosts: readonly string[],
  port: number,
  concurrency = 48,
): Promise<string[]> {
  const found: string[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < hosts.length) {
      const host = hosts[next++]!;
      if (await probeCa(host, port)) found.push(host);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, hosts.length) }, worker));
  return found.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}
