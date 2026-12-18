/**
 * Requêtes Internet des mises à jour (ADR 0081) : module `net` d'Electron (pile réseau de
 * Chromium : magasin de certificats et proxy du SYSTÈME), dans une session dédiée en mémoire,
 * distincte de celle de la fenêtre (où seule la CA du cabinet est épinglée pour son hôte).
 *
 *  - HTTPS seulement, origines en liste blanche, y compris à chaque redirection (suivies à la
 *    main, 5 au plus) ;
 *  - aucun identifiant : pas de cookie (`credentials: 'omit'`), pas de cache, User-Agent
 *    générique ;
 *  - délais : sans données pendant `idleMs` → abandon ; durée totale bornée ;
 *  - taille bornée (en mémoire) ou exacte (fichier, avec SHA-256 calculé au fil de l'eau).
 */
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { net, type Session } from 'electron';
import { HttpStatusError, isAllowedUrl } from './update-manifest.js';

export const USER_AGENT = 'GestionStock-MiseAJour';
const MAX_REDIRECTS = 5;

export interface NetOptions {
  session: Session;
  allowedOrigins: readonly string[];
}

interface StreamOptions {
  maxBytes: number;
  idleMs: number;
  totalMs: number;
  onData: (chunk: Buffer) => void;
}

function stream(url: string, net0: NetOptions, opts: StreamOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!isAllowedUrl(url, net0.allowedOrigins)) {
      reject(new Error(`adresse non autorisée : ${new URL(url).host || url.slice(0, 60)}`));
      return;
    }
    let settled = false;
    let redirects = 0;
    let received = 0;
    const request = net.request({
      url,
      method: 'GET',
      session: net0.session,
      redirect: 'manual',
      credentials: 'omit',
      useSessionCookies: false,
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    const done = (err?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(idle);
      clearTimeout(total);
      if (err) {
        request.abort();
        reject(err);
      } else resolve();
    };
    let idle = setTimeout(() => done(new Error('délai dépassé')), opts.idleMs);
    const total = setTimeout(() => done(new Error('délai total dépassé')), opts.totalMs);
    const touch = (): void => {
      clearTimeout(idle);
      idle = setTimeout(() => done(new Error('délai dépassé')), opts.idleMs);
    };
    request.setHeader('User-Agent', USER_AGENT);
    request.setHeader(
      'Accept',
      url.includes('api.github.com') ? 'application/vnd.github+json' : '*/*',
    );
    request.on('redirect', (_status, _method, location) => {
      touch();
      redirects += 1;
      if (redirects > MAX_REDIRECTS) return done(new Error('trop de redirections'));
      if (!isAllowedUrl(location, net0.allowedOrigins)) {
        let host = '?';
        try {
          host = new URL(location).host;
        } catch {
          /* adresse illisible */
        }
        return done(new Error(`redirection refusée vers ${host}`));
      }
      request.followRedirect();
    });
    request.on('response', (response) => {
      touch();
      if (response.statusCode !== 200) return done(new HttpStatusError(response.statusCode));
      const header = response.headers['content-length'];
      const announced = Number(Array.isArray(header) ? header[0] : header);
      if (Number.isFinite(announced) && announced > opts.maxBytes) {
        return done(new Error('réponse trop volumineuse'));
      }
      response.on('data', (chunk: Buffer) => {
        if (settled) return;
        touch();
        received += chunk.length;
        if (received > opts.maxBytes) return done(new Error('réponse trop volumineuse'));
        try {
          opts.onData(chunk);
        } catch (err) {
          done(err instanceof Error ? err : new Error(String(err)));
        }
      });
      response.on('end', () => done());
      response.on('error', () => done(new Error('réponse interrompue')));
    });
    request.on('error', (err) => done(new Error(`réseau : ${err.message}`)));
    request.end();
  });
}

/** Petite ressource (liste des versions, manifeste, signature), en mémoire. */
export async function fetchBytes(
  options: NetOptions,
  url: string,
  maxBytes: number,
): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  await stream(url, options, {
    maxBytes,
    idleMs: 30_000,
    totalMs: 60_000,
    onData: (c) => chunks.push(c),
  });
  return Buffer.concat(chunks);
}

/**
 * Télécharge `url` dans `file` (créé, 0600, jamais écrasé) en calculant son SHA-256. Refuse dès
 * que la taille dépasse `expectedSize` ; vérifie taille et empreinte à la fin.
 */
export async function downloadFile(
  options: NetOptions,
  url: string,
  file: string,
  expected: { size: number; sha256: string },
  onProgress: (fraction: number) => void,
): Promise<void> {
  const out = createWriteStream(file, { flags: 'wx', mode: 0o600 });
  const opened = new Promise<void>((resolve, reject) => {
    out.once('open', () => resolve());
    out.once('error', reject);
  });
  await opened;
  const hash = createHash('sha256');
  let size = 0;
  let lastReport = 0;
  try {
    await stream(url, options, {
      maxBytes: expected.size,
      idleMs: 60_000,
      totalMs: 60 * 60_000,
      onData: (c) => {
        hash.update(c);
        size += c.length;
        out.write(c);
        const fraction = size / expected.size;
        if (fraction - lastReport >= 0.01) {
          lastReport = fraction;
          onProgress(fraction);
        }
      },
    });
  } finally {
    await new Promise<void>((resolve) => out.end(() => resolve()));
  }
  if (size !== expected.size) throw new Error('fichier incomplet');
  if (hash.digest('hex') !== expected.sha256) throw new Error('empreinte SHA-256 différente');
}
