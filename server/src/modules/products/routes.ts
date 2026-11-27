import { routes } from '@gestion-stock/shared';
import type { ModuleRegistrar } from '../index.js';
import { registerRoute } from '../../http/register-route.js';
import { createProductsService } from './service.js';

export const registerProductRoutes: ModuleRegistrar = (app, deps) => {
  const svc = createProductsService(deps);
  registerRoute(app, routes.listProducts, (c) => svc.list(c.query));
  registerRoute(app, routes.getProduct, (c) => svc.get(c.params.id));
  registerRoute(app, routes.createProduct, (c) => svc.create(c.actor, c.body, c.ip));
  registerRoute(app, routes.updateProduct, (c) => svc.update(c.actor, c.params.id, c.body, c.ip));
  registerRoute(app, routes.archiveProduct, (c) =>
    svc.setArchived(c.actor, c.params.id, true, c.ip),
  );
  registerRoute(app, routes.unarchiveProduct, (c) =>
    svc.setArchived(c.actor, c.params.id, false, c.ip),
  );
  registerRoute(app, routes.addBarcode, (c) => svc.addBarcode(c.actor, c.params.id, c.body, c.ip));
  registerRoute(app, routes.removeBarcode, (c) =>
    svc.removeBarcode(c.actor, c.params.id, c.params.barcodeId, c.ip),
  );
};
