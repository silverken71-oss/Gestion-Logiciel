import type { FastifyInstance } from 'fastify';
import { routes } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import { registerRoute } from '../../http/register-route.js';

export function registerAlertRoutes(app: FastifyInstance, deps: AppDeps): void {
  registerRoute(app, routes.listAlerts, ({ query }) => deps.alerts.list(deps.read, query));
  registerRoute(app, routes.alertSummary, () => deps.alerts.summary(deps.read));
  registerRoute(app, routes.recomputeAlerts, () =>
    deps.withTx((tx) => deps.alerts.recomputeAll(tx)),
  );
}
