/** Routes d'import CSV de produits (admin, local uniquement). */
import type { FastifyInstance } from 'fastify';
import { routes } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import { registerRoute } from '../../http/register-route.js';
import { createImportsService } from './service.js';

export function registerImportsRoutes(app: FastifyInstance, deps: AppDeps): void {
  const service = createImportsService({ clock: deps.clock, audit: deps.audit });

  registerRoute(app, routes.importTemplate, ({ reply }) => {
    reply.header('cache-control', 'no-store');
    return {
      contentType: 'text/csv; charset=utf-8',
      filename: 'modele-import-produits.csv',
      data: new Uint8Array(service.template()),
    };
  });

  registerRoute(app, routes.importProducts, ({ actor, body, query, ip }) => {
    if (query.mode === 'dry-run') {
      // Lecture seule, mais sous verrou pour une vue cohérente des référentiels.
      return deps.withTx((tx) => service.dryRun(tx, actor, body));
    }
    // Transaction unique : tout ou rien.
    return deps.withTx((tx) => service.commit(tx, actor, body, query.token, ip));
  });
}
