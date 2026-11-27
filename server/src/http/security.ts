/**
 * Assemblage de la sécurité HTTP (WP1) branché sur les points d'extension de `register-route.ts` :
 *
 *   onRequest : garde d'IP (403) → garde d'hôte (421) → limite globale par IP (429)
 *               → limite connexion/installation par IP (429) → taille annoncée du corps (413)
 *   preHandler: limite des exports par utilisateur (429)
 *   onSend    : en-têtes de sécurité + CSP (toutes réponses) ; effacement d'un cookie périmé
 *   SecurityHooks : résolution de session (cookie `__Host-gs_sid`), CSRF + Origin,
 *               audit `ACCESS_DENIED` limité à 1/min/utilisateur/route.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ROUTE_LIST, type AnyRouteDef } from '@gestion-stock/shared';
import type { AppDeps } from '../app.js';
import { AppError } from '../errors.js';
import { PasswordHasher, type PasswordHasherOptions } from '../crypto/password.js';
import type { SetupTokenStore } from '../modules/setup/setup-token.js';
import { checkDeclaredLength, JSON_BODY_LIMIT } from './body-limits.js';
import { enforceCsrf } from './csrf.js';
import { createHostMatcher, defaultAllowedHosts, type AllowedHosts } from './host-guard.js';
import { isPrivateAddress } from './ip-guard.js';
import {
  createRateLimiters,
  DEFAULT_RATE_LIMITS,
  type RateLimiter,
  type RateLimiters,
  type RateLimitConfig,
} from './rate-limit.js';
import type { SecurityHooks } from './register-route.js';
import { applySecurityHeaders } from './security-headers.js';
import {
  clearSessionCookie,
  createSessionStore,
  readSessionToken,
  SESSION_COOKIE,
  type ResolvedSession,
  type SessionStore,
} from './session.js';

/** Options de sécurité HTTP et d'authentification (`buildApp({ auth })`). */
export interface AuthOptions {
  /** Noms d'hôte servis (défaut : nom du PC, `.local`, IP LAN, localhost). */
  allowedHosts?: AllowedHosts;
  /** Noms ajoutés aux noms par défaut (ex. nom `ts.net` du canal distant). */
  extraAllowedHosts?: readonly string[];
  /** `--allow-public` : sert aussi les IP publiques (bandeau + audit au démarrage). */
  allowPublic?: boolean;
  rateLimits?: Partial<RateLimitConfig>;
  password?: PasswordHasherOptions;
  /** Jeton d'installation (`data/setup-token.txt`) ; absent = installation locale seulement. */
  setupTokenStore?: SetupTokenStore;
  /** Liste de mots de passe courants (défaut : `assets/common-passwords.txt`). */
  commonPasswords?: ReadonlySet<string>;
}

export interface AuthRuntime {
  options: AuthOptions;
  sessions: SessionStore;
  hasher: PasswordHasher;
  limiters: RateLimiters;
  /** Session de la requête (mise en cache pour la durée de la requête). */
  resolve(request: FastifyRequest): ResolvedSession | null;
  hooks: SecurityHooks;
}

const RUNTIME = Symbol('gs.authRuntime');
const ACCESS_DENIED_INTERVAL_MS = 60_000;

export function getAuthRuntime(app: FastifyInstance): AuthRuntime {
  const rt = (app as unknown as Record<symbol, AuthRuntime | undefined>)[RUNTIME];
  if (!rt) throw new Error('Sécurité HTTP non installée (installHttpSecurity)');
  return rt;
}

const DEFS_BY_ROUTE = new Map<string, AnyRouteDef>(
  ROUTE_LIST.map((d) => [`${d.method} ${d.path}`, d]),
);

function routeDef(request: FastifyRequest): AnyRouteDef | undefined {
  const url = request.routeOptions.url;
  if (url === undefined) return undefined;
  const key = `${request.method} ${url}`;
  return DEFS_BY_ROUTE.get(key);
}

function limit(
  limiter: RateLimiter | null,
  key: string,
  reply: { header(n: string, v: string): unknown },
): void {
  if (!limiter) return;
  const decision = limiter.hit(key);
  if (!decision.allowed) {
    reply.header('retry-after', String(decision.retryAfterSec));
    throw AppError.of('RATE_LIMITED');
  }
}

export function installHttpSecurity(
  app: FastifyInstance,
  deps: AppDeps,
  options: AuthOptions = {},
): AuthRuntime {
  const sessions = createSessionStore(deps);
  const hasher = new PasswordHasher(options.password);
  const limiters = createRateLimiters(
    { ...DEFAULT_RATE_LIMITS, ...options.rateLimits },
    deps.clock,
  );
  const baseHosts = options.allowedHosts ?? defaultAllowedHosts();
  const extraHosts = options.extraAllowedHosts ?? [];
  const hostAllowed = createHostMatcher(
    typeof baseHosts === 'function'
      ? () => [...baseHosts(), ...extraHosts]
      : [...baseHosts, ...extraHosts],
  );

  const cache = new WeakMap<FastifyRequest, ResolvedSession | null>();
  const staleCookie = new WeakSet<FastifyRequest>();
  const deniedAt = new Map<string, number>();

  function resolve(request: FastifyRequest): ResolvedSession | null {
    if (cache.has(request)) return cache.get(request) ?? null;
    let session: ResolvedSession | null = null;
    const token = readSessionToken(request);
    if (token) {
      const r = sessions.resolve(token);
      session = r.session;
      if (!session) staleCookie.add(request);
    } else if (request.headers.cookie?.includes(`${SESSION_COOKIE}=`)) {
      staleCookie.add(request);
    }
    cache.set(request, session);
    return session;
  }

  const hooks: SecurityHooks = {
    resolveSession: resolve,
    checkCsrf(request, _session, def) {
      enforceCsrf(request, def, resolve(request)?.csrfToken ?? null);
    },
    onAccessDenied(request, session, def) {
      const key = `${session.actor.userId}|${def.method} ${def.path}`;
      const now = deps.clock.now().getTime();
      const last = deniedAt.get(key);
      if (last !== undefined && now - last < ACCESS_DENIED_INTERVAL_MS) return;
      if (deniedAt.size > 10_000) deniedAt.clear();
      deniedAt.set(key, now);
      deps.withTx((tx) => {
        deps.audit.record(tx, session.actor, {
          action: 'ACCESS_DENIED',
          entityType: 'route',
          entityId: `${def.method} ${def.path}`.slice(0, 64),
          ip: request.ip,
        });
      });
    },
  };

  app.addHook('onRequest', async (request, reply) => {
    if (!options.allowPublic && !isPrivateAddress(request.ip)) throw AppError.of('IP_FORBIDDEN');
    if (!hostAllowed(request.headers.host)) throw AppError.of('MISDIRECTED_REQUEST');
    limit(limiters.global, request.ip, reply);
    const def = routeDef(request);
    if (def?.rateLimit === 'login') limit(limiters.login, request.ip, reply);
    checkDeclaredLength(request, def?.bodyLimit ?? JSON_BODY_LIMIT);
  });

  app.addHook('preHandler', async (request, reply) => {
    const def = routeDef(request);
    if (def?.rateLimit !== 'export') return;
    const session = resolve(request);
    limit(limiters.export, session ? `user:${session.actor.userId}` : `ip:${request.ip}`, reply);
  });

  app.addHook('onSend', async (request, reply, payload) => {
    applySecurityHeaders(reply);
    if (staleCookie.has(request) && reply.getHeader('set-cookie') === undefined) {
      reply.header('set-cookie', clearSessionCookie());
    }
    return payload;
  });

  const runtime: AuthRuntime = { options, sessions, hasher, limiters, resolve, hooks };
  (app as unknown as Record<symbol, AuthRuntime>)[RUNTIME] = runtime;
  return runtime;
}
