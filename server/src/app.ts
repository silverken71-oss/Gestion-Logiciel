/**
 * Construction de l'application Fastify, testable via `app.inject()` (§9.1).
 * `buildApp({ channel })` : deux instances (LAN, distant) peuvent partager base et services ;
 * le canal est fixé ici par le listener, jamais par un en-tête (§10.2).
 */
import { dirname } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { Channel } from '@gestion-stock/shared';
import type { DbConnection } from './db/connection.js';
import { createReader, createWithTx, type Tx, type WithTx } from './db/tx.js';
import type { Keystore } from './crypto/keystore.js';
import { createAuditService, type AuditService } from './modules/audit/service.js';
import { createAlertsService, type AlertsService } from './modules/alerts/service.js';
import { createEmailService, type EmailService } from './modules/email/service.js';
import type { MailSender } from './modules/email/transport.js';
import { installErrorHandlers } from './http/errors.js';
import {
  assertContractCovered,
  installRouteGuard,
  setRegisterOptions,
  type SecurityHooks,
} from './http/register-route.js';
import { registerCoreRoutes } from './http/core-routes.js';
import { installHttpSecurity, type AuthOptions } from './http/security.js';
import { registerStatic, setStaticSite, type StaticSite } from './http/static.js';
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
  email: EmailService;
  channel: Channel;
  /** Répertoire de données (`keys/`, `backups/`, `tmp/`, …) ; défaut : dossier de la base. */
  dataDir: string;
}

export interface BuildAppOptions {
  /** Connexion ouverte ET migrée. */
  db: DbConnection;
  keystore: Keystore;
  clock?: Clock;
  channel?: Channel;
  dataDir?: string;
  logger?: FastifyServerOptions['logger'];
  /** Points d'extension de sécurité ; défaut : sessions réelles, CSRF/Origin (WP1). */
  security?: SecurityHooks;
  /** Gardes réseau, limiteurs, hachage, jeton d'installation (WP1). */
  auth?: AuthOptions;
  /** Modules à enregistrer (défaut : `modules/index.ts`). */
  modules?: readonly ModuleRegistrar[];
  /**
   * Refuse de démarrer si une route du contrat n'a pas de handler (§5.5). Défaut : activé avec
   * les modules par défaut (tous environnements) ; désactivé quand `modules` est un sous-ensemble.
   */
  checkContract?: boolean;
  /** Surcharge de services (tests ou WP4 pour `alerts`). */
  services?: Partial<Pick<AppDeps, 'audit' | 'alerts' | 'email'>>;
  /** Émetteur SMTP (tests : en mémoire). Défaut : nodemailer. */
  mailSender?: MailSender;
  /** URL du logiciel sur le LAN, citée dans le récapitulatif e-mail. */
  baseUrl?: string;
  /** Dossier de la SPA compilée (web/dist) ; absent ou invalide : API seule. */
  staticDir?: string;
  /** Écoute HTTPS (clé et certificat PEM) ; absent = serveur HTTP (tests, `inject`). */
  https?: { key: string; cert: string };
  /** SPA et fichiers statiques servis hors `/api/` (WP10). */
  staticSite?: StaticSite;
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

  const serverOptions: FastifyServerOptions = {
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
  };
  // `https` est une option du constructeur Fastify ; typée à part pour garder `FastifyInstance`.
  const app = Fastify(
    options.https ? Object.assign(serverOptions, { https: options.https }) : serverOptions,
  );

  const withTx = createWithTx(options.db);
  const read = createReader(options.db);
  const audit =
    options.services?.audit ?? createAuditService({ keystore: options.keystore, clock });
  const deps: AppDeps = {
    db: options.db,
    withTx,
    read,
    keystore: options.keystore,
    clock,
    audit,
    alerts: options.services?.alerts ?? createAlertsService({ clock }),
    email:
      options.services?.email ??
      createEmailService({
        withTx,
        read,
        keystore: options.keystore,
        clock,
        audit,
        ...(options.mailSender ? { sender: options.mailSender } : {}),
        baseUrl: options.baseUrl ?? null,
      }),
    channel,
    dataDir: options.dataDir ?? dirname(options.db.path),
  };
  app.decorate('deps', deps);
  const httpSecurity = installHttpSecurity(app, deps, options.auth);
  setRegisterOptions(app, { channel, security: options.security ?? httpSecurity.hooks });

  // JSON uniquement, plus CSV (import) et flux binaire (restauration) sur leurs routes dédiées.
  app.removeContentTypeParser('text/plain');
  app.addContentTypeParser('text/csv', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => {
    done(null, payload);
  });

  if (options.staticSite) setStaticSite(app, options.staticSite);
  installErrorHandlers(app);
  installRouteGuard(app);
  registerCoreRoutes(app);
  for (const register of options.modules ?? defaultModules) register(app, deps);

  if (options.staticDir) registerStatic(app, options.staticDir);

  await app.ready();
  if (options.checkContract ?? options.modules === undefined) {
    try {
      assertContractCovered(app);
    } catch (err) {
      await app.close();
      throw err;
    }
  }
  return app;
}
