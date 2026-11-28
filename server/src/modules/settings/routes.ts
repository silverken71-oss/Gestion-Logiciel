/** Routes des réglages généraux (§4.2) : `GET/PATCH /settings` (admin), `GET /settings/public`. */
import type { FastifyInstance } from 'fastify';
import { routes } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import { registerRoute } from '../../http/register-route.js';
import { publicSettings } from '../auth/service.js';
import { readGeneralSettings, updateGeneralSettings } from './service.js';

export function registerSettingsRoutes(app: FastifyInstance, deps: AppDeps): void {
  registerRoute(app, routes.getSettings, () => readGeneralSettings(deps.read));
  registerRoute(app, routes.updateSettings, ({ actor, body, ip }) =>
    deps.withTx((tx) => updateGeneralSettings(deps, tx, actor, body, ip)),
  );
  registerRoute(app, routes.getPublicSettings, () => publicSettings(deps.read));
}
