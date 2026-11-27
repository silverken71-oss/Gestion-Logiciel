import type { FastifyInstance } from 'fastify';
import { routes } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import { AppError } from '../../errors.js';
import { registerRoute } from '../../http/register-route.js';
import { readSetting } from '../alerts/snapshot.js';
import { buildOfflineSnapshot, snapshotEtag } from './service.js';

export function registerOfflineRoutes(app: FastifyInstance, deps: AppDeps): void {
  registerRoute(app, routes.offlineSnapshot, ({ request, reply }) => {
    // Consultation hors ligne désactivée par l'admin : aucun instantané n'est délivré.
    if (!readSetting(deps.read, 'offlineEnabled')) throw AppError.of('FORBIDDEN');
    const snapshot = buildOfflineSnapshot(deps.read, deps.clock.now());
    const etag = snapshotEtag(snapshot);
    reply.header('etag', etag);
    if (request.headers['if-none-match'] === etag) {
      // Inchangé : 304 sans corps (la réponse est déjà envoyée, le contrôle de schéma est sauté).
      void reply.code(304).send();
      return undefined as never;
    }
    return snapshot;
  });
}
