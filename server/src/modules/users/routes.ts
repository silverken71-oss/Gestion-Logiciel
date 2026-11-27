import type { FastifyInstance } from 'fastify';
import { routes } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import { registerRoute } from '../../http/register-route.js';
import { getAuthRuntime } from '../../http/security.js';
import { createUsersService } from './service.js';

export function registerUserRoutes(app: FastifyInstance, deps: AppDeps): void {
  const users = createUsersService(deps, getAuthRuntime(app));

  registerRoute(app, routes.listUsers, () => users.list());
  registerRoute(app, routes.createUser, ({ actor, body, ip }) => users.create(actor, body, ip));
  registerRoute(app, routes.updateUser, ({ actor, params, body, ip }) =>
    users.update(actor, params.id, body, ip),
  );
  registerRoute(app, routes.resetUserPassword, async ({ actor, params, body, ip }) => {
    await users.resetPassword(actor, params.id, body.temporaryPassword, ip);
    return undefined;
  });
  registerRoute(app, routes.unlockUser, ({ actor, params, ip }) => {
    users.unlock(actor, params.id, ip);
    return undefined;
  });
  registerRoute(app, routes.anonymizeUser, ({ actor, params, ip }) => {
    users.anonymize(actor, params.id, ip);
    return undefined;
  });
  registerRoute(app, routes.exportUser, ({ params }) => users.exportData(params.id));
}
