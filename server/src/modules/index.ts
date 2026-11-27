/**
 * Registre des modules métier. Chaque lot ajoute UNE ligne ici pour brancher ses routes
 * (`server/src/modules/<module>/routes.ts`), ce qui limite les conflits entre lots parallèles.
 */
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.js';
import { registerInventoryRoutes } from './inventory/routes.js';
import { registerStockRoutes } from './stock/routes.js';

export type ModuleRegistrar = (app: FastifyInstance, deps: AppDeps) => void;

export const modules: readonly ModuleRegistrar[] = [
  // WP1 : auth, setup, users — WP2 : catalogue — WP3 : stock — WP4 : alertes, e-mail — …
  registerStockRoutes,
  registerInventoryRoutes,
];
