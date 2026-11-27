/** Routes du stock et des mouvements (§4.2). */
import { routes } from '@gestion-stock/shared';
import { OperationResult } from '@gestion-stock/shared/schemas/stock';
import type { FastifyReply } from 'fastify';
import type { ModuleRegistrar } from '../index.js';
import { registerRoute } from '../../http/register-route.js';
import { createStockService, type OperationOutcome } from './service.js';
import { listStock, movementHistory, orderSuggestions, previewExit } from './queries.js';

/** Rejeu idempotent : 200 avec le résultat existant (au lieu de 201, §4.1). */
function respond(reply: FastifyReply, outcome: OperationOutcome): OperationOutcome['result'] {
  if (outcome.replayed) {
    void reply
      .code(200)
      .type('application/json; charset=utf-8')
      .send(OperationResult.parse(outcome.result));
  }
  return outcome.result;
}

export const registerStockRoutes: ModuleRegistrar = (app, deps) => {
  const stock = createStockService(deps);

  registerRoute(app, routes.listStock, ({ query }) => listStock(deps.read, deps.clock, query));
  registerRoute(app, routes.orderSuggestions, () => orderSuggestions(deps.read, deps.clock));
  registerRoute(app, routes.previewExit, ({ body }) => previewExit(deps.read, deps.clock, body));
  registerRoute(app, routes.listMovements, ({ query }) => movementHistory(deps.read, query));

  registerRoute(app, routes.createEntries, ({ actor, body, ip, reply }) =>
    respond(reply, stock.createEntries(actor, body, ip)),
  );
  registerRoute(app, routes.createExit, ({ actor, body, ip, reply }) =>
    respond(reply, stock.createExit(actor, body, ip)),
  );
  registerRoute(app, routes.createTransfer, ({ actor, body, ip, reply }) =>
    respond(reply, stock.createTransfer(actor, body, ip)),
  );
  registerRoute(app, routes.createAdjustment, ({ actor, body, ip, reply }) =>
    respond(reply, stock.createAdjustment(actor, body, ip)),
  );
  registerRoute(app, routes.cancelMovement, ({ actor, body, params, ip }) =>
    stock.cancelMovement(actor, params.id, body.note, ip),
  );
};
