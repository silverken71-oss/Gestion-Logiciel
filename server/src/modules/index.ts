/**
 * Registre des modules métier. Chaque lot ajoute UNE ligne ici pour brancher ses routes
 * (`server/src/modules/<module>/routes.ts`), ce qui limite les conflits entre lots parallèles.
 */
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.js';
import { registerAuditRoutes } from './audit/routes.js';
import { registerBackupRoutes } from './backup/routes.js';
import { registerSystemRoutes } from './system/routes.js';

export type ModuleRegistrar = (app: FastifyInstance, deps: AppDeps) => void;

export const modules: readonly ModuleRegistrar[] = [
  // WP1 : auth, setup, users — WP2 : catalogue — WP3 : stock — WP4 : alertes, e-mail — …
  registerBackupRoutes, // WP7
  registerAuditRoutes, // WP7
  registerSystemRoutes, // WP7
];
