/** Routes du socle, sans dépendance à un module métier. */
import type { FastifyInstance } from 'fastify';
import { routes } from '@gestion-stock/shared';
import { registerRoute } from './register-route.js';

export function registerCoreRoutes(app: FastifyInstance): void {
  // Ne révèle rien d'autre que l'état (ni version, ni nom d'hôte).
  registerRoute(app, routes.health, () => ({ status: 'ok' as const }));
}
