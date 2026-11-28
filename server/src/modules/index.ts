/**
 * Registre des modules métier. Chaque lot ajoute UNE ligne ici pour brancher ses routes
 * (`server/src/modules/<module>/routes.ts`), ce qui limite les conflits entre lots parallèles.
 */
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.js';
import { registerCategoryRoutes } from './categories/routes.js';
import { registerProductRoutes } from './products/routes.js';
import { registerLocationRoutes } from './locations/routes.js';
import { registerKitRoutes } from './kits/routes.js';
import { registerScanRoutes } from './scan/routes.js';
import { registerAlertRoutes } from './alerts/routes.js';
import { registerEmailRoutes } from './email/routes.js';
import { registerExportsRoutes } from './exports/routes.js';
import { registerImportsRoutes } from './imports/routes.js';
import { registerInventoryRoutes } from './inventory/routes.js';
import { registerStockRoutes } from './stock/routes.js';
import { registerAuditRoutes } from './audit/routes.js';
import { registerBackupRoutes } from './backup/routes.js';
import { registerSystemRoutes } from './system/routes.js';
import { registerAuthModules } from './auth/routes.js';
import { registerOfflineRoutes } from './offline/routes.js';
import { registerSettingsRoutes } from './settings/routes.js';

export type ModuleRegistrar = (app: FastifyInstance, deps: AppDeps) => void;

export const modules: readonly ModuleRegistrar[] = [
  // WP1 : auth, setup, users — WP3 : stock — …
  // WP2 : catalogue
  registerCategoryRoutes,
  registerProductRoutes,
  registerLocationRoutes,
  registerKitRoutes,
  registerScanRoutes,
  // WP4 : alertes, e-mail
  registerAlertRoutes,
  registerEmailRoutes,
  registerExportsRoutes,
  registerImportsRoutes, // WP6
  registerStockRoutes,
  registerInventoryRoutes,
  registerBackupRoutes, // WP7
  registerAuditRoutes, // WP7
  registerSystemRoutes, // WP7
  registerAuthModules, // WP1 : installation, authentification, utilisateurs
  registerOfflineRoutes, // WP12
  registerSettingsRoutes, // réglages généraux (GET/PATCH /settings, /settings/public)
];
