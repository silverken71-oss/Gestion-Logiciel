import { routes } from '@gestion-stock/shared';
import type { ModuleRegistrar } from '../index.js';
import { registerRoute } from '../../http/register-route.js';
import { createLocationsService } from './service.js';

export const registerLocationRoutes: ModuleRegistrar = (app, deps) => {
  const svc = createLocationsService(deps);
  registerRoute(app, routes.listLocations, (c) => svc.list(c.query));
  registerRoute(app, routes.createLocation, (c) => svc.create(c.actor, c.body, c.ip));
  registerRoute(app, routes.updateLocation, (c) => svc.update(c.actor, c.params.id, c.body, c.ip));
};
