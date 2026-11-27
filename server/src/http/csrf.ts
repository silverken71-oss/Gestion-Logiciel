/**
 * CSRF et contrôle d'origine (§5.4) pour toute méthode non sûre :
 * - `Origin` (ou, à défaut, l'origine du `Referer`) doit être exactement l'origine servie
 *   (`<schéma>://<Host>`, `Host` déjà validé par la garde d'hôte) — y compris `/auth/login`
 *   et `/setup` ;
 * - sur une route authentifiée : en-tête `X-CSRF-Token` égal au jeton synchronisé de la
 *   session (comparaison à temps constant).
 */
import type { FastifyRequest } from 'fastify';
import type { AnyRouteDef } from '@gestion-stock/shared';
import { AppError } from '../errors.js';
import { safeEqual } from '../crypto/tokens.js';

export const CSRF_HEADER = 'x-csrf-token';

/** Origine attendue de la requête, telle que servie (schéma du listener + `Host`). */
export function servedOrigin(request: FastifyRequest): string | null {
  const host = request.headers.host?.trim().toLowerCase();
  if (!host) return null;
  return `${request.protocol}://${host}`;
}

function headerValue(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? undefined : v; // en-tête dupliqué : refus
}

/** Origine déclarée par le navigateur (`Origin`, sinon origine du `Referer`). */
export function requestOrigin(request: FastifyRequest): string | null {
  const origin = headerValue(request.headers.origin);
  if (origin !== undefined) return origin === 'null' ? null : origin.trim().toLowerCase();
  const referer = headerValue(request.headers.referer);
  if (referer === undefined) return null;
  try {
    const u = new URL(referer);
    return u.origin === 'null' ? null : u.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function checkOrigin(request: FastifyRequest): void {
  const expected = servedOrigin(request);
  const actual = requestOrigin(request);
  // `URL` normalise le port par défaut ; on fait de même pour l'attendu.
  const norm = (o: string): string => {
    try {
      return new URL(o).origin.toLowerCase();
    } catch {
      return o;
    }
  };
  if (!expected || !actual || norm(actual) !== norm(expected)) throw AppError.of('ORIGIN_INVALID');
}

export function checkCsrfToken(request: FastifyRequest, expected: string): void {
  const provided = headerValue(request.headers[CSRF_HEADER]);
  if (typeof provided !== 'string' || provided.length === 0 || !safeEqual(provided, expected)) {
    throw AppError.of('CSRF_INVALID');
  }
}

/**
 * Contrôle complet : origine pour tous ; jeton synchronisé dès que la route n'est pas publique.
 * `csrfToken` = jeton de la session résolue (null si anonyme).
 */
export function enforceCsrf(
  request: FastifyRequest,
  def: AnyRouteDef,
  csrfToken: string | null,
): void {
  checkOrigin(request);
  if (def.access === 'public') return;
  if (!csrfToken) throw AppError.of('CSRF_INVALID');
  checkCsrfToken(request, csrfToken);
}
