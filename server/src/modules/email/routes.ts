import type { FastifyInstance } from 'fastify';
import { routes } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import { registerRoute } from '../../http/register-route.js';

export function registerEmailRoutes(app: FastifyInstance, deps: AppDeps): void {
  registerRoute(app, routes.getEmailSettings, () => deps.email.getSettings(deps.read));
  registerRoute(app, routes.putEmailSettings, ({ actor, body, ip }) =>
    deps.withTx((tx) => deps.email.putSettings(tx, actor, body, ip)),
  );
  registerRoute(app, routes.testEmail, ({ actor, body }) => deps.email.sendTest(actor, body.to));
}
