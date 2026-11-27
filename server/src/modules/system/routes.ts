/** Routes système (§4.2, admin) : informations et contrôle d'intégrité. */
import type { FastifyInstance } from 'fastify';
import { routes } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import { registerRoute } from '../../http/register-route.js';
import { runIntegrityCheck, systemInfo } from './service.js';

export function registerSystemRoutes(app: FastifyInstance, deps: AppDeps): void {
  registerRoute(app, routes.systemInfo, () => systemInfo(deps));
  registerRoute(app, routes.systemIntegrity, ({ actor, ip }) => runIntegrityCheck(deps, actor, ip));
}
