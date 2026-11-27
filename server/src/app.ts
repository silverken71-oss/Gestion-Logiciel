/**
 * Construction de l'application Fastify, testable via `app.inject()` (§9.1).
 * `buildApp({ channel })` : deux instances (LAN, distant) peuvent partager base et services ;
 * le canal est fixé ici par le listener, jamais par un en-tête (§10.2).
 */
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { Channel } from '@gestion-stock/shared';
import type { DbConnection } from './db/connection.js';
import { createReader, createWithTx, type Tx, type WithTx } from './db/tx.js';
import type { Keystore } from './crypto/keystore.js';
import { createAuditService, type AuditService } from './modules/audit/service.js';
import { createAlertsService, type AlertsService } from './modules/alerts/service.js';
import { installErrorHandlers } from './http/errors.js';
import {
  installRouteGuard,
  setRegisterOptions,
  type SecurityHooks,
} from './http/register-route.js';
import { registerCoreRoutes } from './http/core-routes.js';
import { installHttpSecurity, type AuthOptions } from './http/security.js';
import { modules as defaultModules, type ModuleRegistrar } from './modules/index.js';
import { systemClock, type Clock } from './types.js';

/** Services partagés passés aux modules (injection explicite, pas de singleton global). */
export interface AppDeps {
  db: DbConnection;
  withTx: WithTx;
  /** Lecture hors transaction. */
  read: Tx;
  keystore: Keystore;
  clock: Clock;
  audit: AuditService;
  alerts: AlertsService;
  channel: Channel;
}

export interface BuildAppOptions {
  /** Connexion ouverte ET migrée. */
  db: DbConnection;
  keystore: Keystore;
  clock?: Clock;
  channel?: Channel;
  logger?: FastifyServerOptions['logger'];
  /** Points d'extension de sécurité ; défaut : sessions réelles, CSRF/Origin (WP1). */
  security?: SecurityHooks;
  /** Gardes réseau, limiteurs, hachage, jeton d'installation (WP1). */
  auth?: AuthOptions;
  /** Modules à enregistrer (défaut : `modules/index.ts`). */
  modules?: readonly ModuleRegistrar[];
  /** Surcharge de services (tests ou WP4 pour `alerts`). */
  services?: Partial<Pick<AppDeps, 'audit' | 'alerts'>>;
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: AppDeps;
  }
}

/** Journal technique : jamais de cookie, jeton, mot de passe ni code (§5.14). */
export const LOG_REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-csrf-token"]',
  'req.headers["x-gs-relay-auth"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.newPassword',
  '*.currentPassword',
  '*.temporaryPassword',
  '*.recoveryCode',
  '*.setupToken',
];

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const clock = options.clock ?? systemClock;
  const channel = options.channel ?? 'local';

  const app = Fastify({
    logger:
      options.logger === undefined
        ? { level: 'info', redact: { paths: LOG_REDACT_PATHS, censor: '[MASQUÉ]' } }
        : options.logger,
    bodyLimit: 64 * 1024,
    requestTimeout: 30_000,
    connectionTimeout: 10_000,
    trustProxy: false,
    onProtoPoisoning: 'error',
    onConstructorPoisoning: 'error',
    exposeHeadRoutes: false,
    return503OnClosing: true,
    routerOptions: { caseSensitive: true, ignoreTrailingSlash: false, maxParamLength: 200 },
  });

  const deps: AppDeps = {
    db: options.db,
    withTx: createWithTx(options.db),
    read: createReader(options.db),
    keystore: options.keystore,
    clock,
    audit: options.services?.audit ?? createAuditService({ keystore: options.keystore, clock }),
    alerts: options.services?.alerts ?? createAlertsService(),
    channel,
  };
  app.decorate('deps', deps);
  const httpSecurity = installHttpSecurity(app, deps, options.auth);
  setRegisterOptions(app, { channel, security: options.security ?? httpSecurity.hooks });

  // JSON uniquement, plus CSV (import) et flux binaire (restauration) sur leurs routes dédiées.
  app.removeContentTypeParser('text/plain');
  app.addContentTypeParser('text/csv', { parseAs: 'string' }, (_req, body, done) => {
    done(null, body);
  });
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => {
    done(null, payload);
  });

  installErrorHandlers(app);
  installRouteGuard(app);
  registerCoreRoutes(app);
  for (const register of options.modules ?? defaultModules) register(app, deps);

  await app.ready();
  return app;
}
