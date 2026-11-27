/**
 * Limites de taille des corps (§5.6) : JSON 64 Kio (défaut global de Fastify, `app.ts`),
 * import CSV 2 Mio, restauration 500 Mio (déclarées par route dans `routes.ts`).
 *
 * Contrôle précoce (`onRequest`) : un `Content-Length` annoncé au-delà de la limite de la route
 * est refusé en 413 avant toute lecture du corps — y compris pour les flux binaires, que le
 * parseur de Fastify ne borne pas (le module de restauration plafonne en plus le flux réel).
 */
import type { FastifyRequest } from 'fastify';
import { AppError } from '../errors.js';

export const JSON_BODY_LIMIT = 64 * 1024;
export const CSV_BODY_LIMIT = 2 * 1024 * 1024;
export const RESTORE_BODY_LIMIT = 500 * 1024 * 1024;

/** Lève 413 si le corps annoncé dépasse `limit` ; 400 si `Content-Length` est illisible. */
export function checkDeclaredLength(request: FastifyRequest, limit: number): void {
  const raw = request.headers['content-length'];
  if (raw === undefined) return;
  if (Array.isArray(raw) || !/^\d{1,15}$/.test(raw)) throw AppError.of('INVALID_JSON');
  if (Number(raw) > limit) throw AppError.of('PAYLOAD_TOO_LARGE');
}
