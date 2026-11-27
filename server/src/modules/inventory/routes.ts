/** Routes des inventaires et des contrôles de trousse (§4.2). */
import { routes } from '@gestion-stock/shared';
import type { ModuleRegistrar } from '../index.js';
import { registerRoute } from '../../http/register-route.js';
import { createInventoryService } from './service.js';
import { createKitCheckService } from './kit-checks.js';

export const registerInventoryRoutes: ModuleRegistrar = (app, deps) => {
  const inventory = createInventoryService(deps);
  const kits = createKitCheckService(deps);

  registerRoute(app, routes.createInventory, ({ actor, body, ip }) =>
    inventory.create(actor, body, ip),
  );
  registerRoute(app, routes.listInventories, ({ query }) => inventory.list(query));
  registerRoute(app, routes.getInventory, ({ params }) => inventory.detail(params.id));
  registerRoute(app, routes.putInventoryLine, ({ actor, params, body }) =>
    inventory.putLine(actor, params.id, body),
  );
  registerRoute(app, routes.validateInventory, ({ actor, params, body, ip }) =>
    inventory.validate(actor, params.id, body, ip),
  );
  registerRoute(app, routes.cancelInventory, ({ actor, params, ip }) => {
    inventory.cancel(actor, params.id, ip);
    return undefined;
  });

  registerRoute(app, routes.prepareKitCheck, ({ params }) => kits.prepare(params.id));
  registerRoute(app, routes.createKitCheck, ({ actor, params, body, ip }) =>
    kits.create(actor, params.id, body, ip),
  );
  registerRoute(app, routes.listKitChecks, ({ params }) => kits.list(params.id));
};
