import { routes } from '@gestion-stock/shared';
import type { ModuleRegistrar } from '../index.js';
import { registerRoute } from '../../http/register-route.js';
import { createCategoriesService } from './service.js';

export const registerCategoryRoutes: ModuleRegistrar = (app, deps) => {
  const svc = createCategoriesService(deps);
  registerRoute(app, routes.listCategories, () => svc.list());
  registerRoute(app, routes.createCategory, (c) => svc.create(c.actor, c.body, c.ip));
  registerRoute(app, routes.updateCategory, (c) => svc.update(c.actor, c.params.id, c.body, c.ip));
};
