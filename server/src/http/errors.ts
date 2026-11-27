/**
 * Format d'erreur unique `{ error: { code, message, fields?, details? } }` (§4.1).
 * Aucune pile d'appels, aucun SQL, aucun message interne n'est renvoyé au client.
 */
import type { FastifyError, FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { getStaticSite, isApiPath } from './static.js';

/** Convertit une erreur zod en `fields` (premier message par champ). */
export function zodFields(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const keys =
      issue.code === 'unrecognized_keys'
        ? issue.keys.map((k) => [...issue.path, k].join('.'))
        : [issue.path.join('.') || '_'];
    for (const key of keys) fields[key] ??= issue.message;
  }
  return fields;
}

export function validationError(error: z.ZodError): AppError {
  return AppError.of('VALIDATION_ERROR', undefined, { fields: zodFields(error) });
}

/** Traduit les erreurs Fastify connues ; tout le reste devient 500 INTERNAL_ERROR. */
function toAppError(err: FastifyError | Error): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof z.ZodError) return validationError(err);
  const fe = err as Partial<FastifyError>;
  switch (fe.code) {
    case 'FST_ERR_CTP_INVALID_MEDIA_TYPE':
    case 'FST_ERR_CTP_INVALID_TYPE':
      return AppError.of('UNSUPPORTED_MEDIA_TYPE');
    case 'FST_ERR_CTP_BODY_TOO_LARGE':
      return AppError.of('PAYLOAD_TOO_LARGE');
    case 'FST_ERR_CTP_EMPTY_JSON_BODY':
    case 'FST_ERR_CTP_INVALID_CONTENT_LENGTH':
      return AppError.of('INVALID_JSON');
    default:
      break;
  }
  if (fe.statusCode === 400) return AppError.of('INVALID_JSON');
  if (fe.statusCode === 413) return AppError.of('PAYLOAD_TOO_LARGE');
  if (fe.statusCode === 415) return AppError.of('UNSUPPORTED_MEDIA_TYPE');
  return AppError.of('INTERNAL_ERROR');
}

export function installErrorHandlers(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | Error, request, reply) => {
    const appError = toAppError(err);
    if (appError.status >= 500) {
      request.log.error({ err }, 'erreur interne');
    }
    void reply
      .code(appError.status)
      .type('application/json; charset=utf-8')
      .send(appError.toBody());
  });

  app.setNotFoundHandler((request, reply) => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const pathname = request.url.split('?', 1)[0] ?? '/';
      const file = isApiPath(pathname) ? null : getStaticSite(app)?.(pathname);
      if (file) {
        if (request.headers['if-none-match'] === file.etag) {
          void reply
            .code(304)
            .header('etag', file.etag)
            .header('cache-control', file.cacheControl)
            .send();
          return;
        }
        void reply
          .code(200)
          .type(file.type)
          .header('etag', file.etag)
          .header('cache-control', file.cacheControl)
          .send(request.method === 'HEAD' ? undefined : file.body);
        return;
      }
    }
    void reply
      .code(404)
      .type('application/json; charset=utf-8')
      .send(AppError.of('NOT_FOUND').toBody());
  });
}
