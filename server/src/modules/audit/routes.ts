/** Routes du journal d'audit (§4.2, admin). La consultation elle-même n'est pas auditée. */
import type { FastifyInstance } from 'fastify';
import { routes } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import { registerRoute } from '../../http/register-route.js';
import { listAudit, purgeAudit, verifyAudit } from './admin.js';

export function registerAuditRoutes(app: FastifyInstance, deps: AppDeps): void {
  registerRoute(app, routes.listAudit, ({ query }) => listAudit(deps, query));

  registerRoute(app, routes.verifyAudit, ({ actor, ip }) => verifyAudit(deps, actor, ip));

  registerRoute(app, routes.purgeAudit, ({ actor, ip }) => purgeAudit(deps, actor, ip));
}
