/**
 * Enregistrement des routes avec contrôle d'accès REFUSÉ PAR DÉFAUT (§5.5).
 *
 * - Seules les routes déclarées dans `shared/contracts/routes.ts` peuvent être enregistrées ;
 *   une déclaration sans `access` valide fait échouer le démarrage.
 * - Toute route Fastify ajoutée sans passer par `registerRoute` fait échouer le démarrage
 *   (hook `onRoute`, voir `installRouteGuard`).
 * - Chaîne de contrôle avant le handler : canal → type de contenu → session valide → compte actif
 *   → rôle → `must_change_password` → CSRF/Origin (WP1) → validation zod stricte.
 * - La réponse est filtrée par le schéma `response` (les clés non déclarées sont retirées).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest, RouteOptions } from 'fastify';
import type { z } from 'zod';
import {
  ACCESS_LEVELS,
  ROUTE_LIST,
  routes,
  type AnyRouteDef,
  type RouteName,
  type BodyKind,
  type Channel,
} from '@gestion-stock/shared';
import { FilePayload } from '@gestion-stock/shared/schemas/common';
import { AppError } from '../errors.js';
import type { Actor } from '../types.js';
import { validationError } from './errors.js';

/** Session résolue par WP1 (cookie `__Host-gs_sid`). */
export interface SessionInfo {
  actor: Actor;
  isActive: boolean;
  mustChangePassword: boolean;
}

/** Points d'extension de sécurité fournis par WP1 (sessions, CSRF/Origin, audit des refus). */
export interface SecurityHooks {
  /** Résout la session de la requête ; `null` = anonyme. Défaut : toujours anonyme. */
  resolveSession?: (request: FastifyRequest) => SessionInfo | null | Promise<SessionInfo | null>;
  /** Contrôle CSRF + Origin des méthodes non sûres ; lève une `AppError` pour refuser. */
  checkCsrf?: (request: FastifyRequest, session: SessionInfo | null, def: AnyRouteDef) => void;
  /** Notifié à chaque 403 sur route admin (audit `ACCESS_DENIED` limité, §5.5). */
  onAccessDenied?: (request: FastifyRequest, session: SessionInfo, def: AnyRouteDef) => void;
}

type Field<D, F extends string> = F extends keyof D ? D[F] : undefined;
type Out<S> = S extends z.ZodType ? z.output<S> : undefined;

export interface RouteContext<D extends AnyRouteDef> {
  /** `null` uniquement sur une route publique sans session. */
  actor: D['access'] extends 'public' ? Actor | null : Actor;
  body: Out<Field<D, 'body'>>;
  query: Out<Field<D, 'query'>>;
  params: Out<Field<D, 'params'>>;
  ip: string;
  channel: Channel;
  /** Accès bas niveau, à n'utiliser qu'exceptionnellement (cookies, ETag, flux). */
  request: FastifyRequest;
  reply: FastifyReply;
}

export type RouteResult<D extends AnyRouteDef> = z.input<D['response']>;
export type RouteHandler<D extends AnyRouteDef> = (
  ctx: RouteContext<D>,
) => RouteResult<D> | Promise<RouteResult<D>>;

/** Marqueur posé dans `config` par registerRoute ; vérifié par le garde `onRoute`. */
const DECLARED = Symbol('gs.declaredRoute');
/**
 * Exception explicite au registre, réservée aux routes d'infrastructure sans données
 * (ex. fichiers statiques de la SPA, WP8/WP10). Toute utilisation doit être justifiée en revue.
 */
export const INFRASTRUCTURE_ROUTE = Symbol('gs.infrastructureRoute');

const DECLARED_DEFS = new Set<AnyRouteDef>(Object.values(routes));
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const CONTENT_TYPES: Record<BodyKind, string> = {
  json: 'application/json',
  csv: 'text/csv',
  binary: 'application/octet-stream',
};

/** Installe le garde global : aucune route ne peut contourner le registre. */
export function installRouteGuard(app: FastifyInstance): void {
  app.addHook('onRoute', (opts: RouteOptions) => {
    const config = (opts.config ?? {}) as Record<symbol, unknown>;
    if (config[DECLARED] !== true && config[INFRASTRUCTURE_ROUTE] !== true) {
      throw new Error(
        `Route ${String(opts.method)} ${opts.url} enregistrée hors registre (shared/contracts/routes.ts)`,
      );
    }
  });
}

/**
 * Routes du contrat volontairement servies HORS registre, avec leur justification. Toute autre
 * route de `routes.ts` doit avoir un handler (`assertContractCovered`, appelé par buildApp).
 * Les routes de l'accès distant et de la 2FA (§10, WP13) ne figurent pas encore dans `routes.ts` :
 * elles n'ont donc pas à être exemptées ici ; elles le seront (ou implémentées) à leur ajout.
 */
export const CONTRACT_EXEMPTIONS: Readonly<Partial<Record<RouteName, string>>> = {
  caCertificate:
    'Fichier public de la CA locale servi par le site statique TLS (main.ts : tls.caSite, ' +
    'et écoute HTTP 8080 plain-http.ts), sans donnée ni session ; déclaré pour le client typé.',
};

/**
 * Vérifie que chaque route du contrat a un handler enregistré (hors exemptions justifiées).
 * Lève une erreur listant les routes manquantes : le démarrage échoue (§5.5).
 */
export function assertContractCovered(app: FastifyInstance): void {
  const missing = ROUTE_LIST.filter(
    (r) =>
      CONTRACT_EXEMPTIONS[r.name] === undefined && !app.hasRoute({ method: r.method, url: r.path }),
  ).map((r) => `${r.name} (${r.method} ${r.path})`);
  if (missing.length > 0) {
    throw new Error(
      `Routes du contrat sans handler (shared/contracts/routes.ts) : ${missing.join(', ')}`,
    );
  }
}

function assertDeclared(def: AnyRouteDef): void {
  if (!DECLARED_DEFS.has(def)) {
    throw new Error(`Route ${def.method} ${def.path} absente de shared/contracts/routes.ts`);
  }
  if (!ACCESS_LEVELS.includes(def.access)) {
    throw new Error(`Route ${def.method} ${def.path} sans accès valide (refus par défaut)`);
  }
  if (def.tracedRead === true && def.method !== 'GET') {
    throw new Error(`Route ${def.method} ${def.path} : « lecture tracée » réservée aux GET`);
  }
}

function mediaType(request: FastifyRequest): string | undefined {
  return request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase();
}

function hasBody(request: FastifyRequest): boolean {
  return request.body !== undefined && request.body !== null;
}

export interface RegisterOptions {
  channel: Channel;
  security: SecurityHooks;
}

/** Options de canal et de sécurité de l'instance (posées par buildApp). */
export const REGISTER_OPTIONS = Symbol('gs.registerOptions');

function getRegisterOptions(app: FastifyInstance): RegisterOptions {
  const opts = (app as unknown as Record<symbol, RegisterOptions | undefined>)[REGISTER_OPTIONS];
  if (!opts) throw new Error('registerRoute : instance non construite par buildApp');
  return opts;
}

export function setRegisterOptions(app: FastifyInstance, opts: RegisterOptions): void {
  (app as unknown as Record<symbol, RegisterOptions>)[REGISTER_OPTIONS] = opts;
}

export function registerRoute<D extends AnyRouteDef>(
  app: FastifyInstance,
  def: D,
  handler: RouteHandler<D>,
): void {
  assertDeclared(def);
  const { channel, security } = getRegisterOptions(app);
  const bodyKind: BodyKind = def.bodyKind ?? 'json';
  const successStatus = def.status ?? 200;
  const isFile = def.response === FilePayload;

  async function access(request: FastifyRequest): Promise<SessionInfo | null> {
    // 1. Canal distant : refus sauf route explicitement autorisée (§10.5).
    if (channel === 'remote' && def.remote !== true) throw AppError.of('LOCAL_ONLY');

    // 2. Session, compte actif, rôle, mot de passe à changer.
    const session = (await security.resolveSession?.(request)) ?? null;
    if (def.access !== 'public') {
      if (!session) throw AppError.of('UNAUTHENTICATED');
      if (!session.isActive) throw AppError.of('UNAUTHENTICATED');
      const needsAdmin =
        def.access === 'admin' ||
        (def.adminWhen?.((request.params ?? {}) as Record<string, unknown>) ?? false);
      if (needsAdmin && session.actor.role !== 'admin') {
        security.onAccessDenied?.(request, session, def);
        throw AppError.of('FORBIDDEN');
      }
      if (session.mustChangePassword && def.allowWhenPasswordChangeRequired !== true) {
        throw AppError.of('PASSWORD_CHANGE_REQUIRED');
      }
    }

    // 3. Type de contenu : celui de la route uniquement (sinon 415), après l'authentification
    //    pour ne rien révéler de la route à un anonyme.
    if (hasBody(request) || (def.bodyKind && def.bodyKind !== 'json')) {
      const type = mediaType(request);
      if (type !== CONTENT_TYPES[bodyKind]) throw AppError.of('UNSUPPORTED_MEDIA_TYPE');
    }

    // 4. CSRF + Origin pour toute méthode non sûre, publiques comprises (§5.4).
    if (UNSAFE_METHODS.has(def.method)) security.checkCsrf?.(request, session, def);
    return session;
  }

  function parse<T>(schema: z.ZodType<T> | undefined, value: unknown, allowEmpty: boolean): T {
    if (!schema) {
      const empty =
        value === undefined ||
        value === null ||
        (typeof value === 'object' && Object.keys(value).length === 0);
      if (!empty && !allowEmpty)
        throw AppError.of('VALIDATION_ERROR', undefined, { message: 'Paramètres inattendus' });
      return undefined as T;
    }
    const result = schema.safeParse(value ?? {});
    if (!result.success) throw validationError(result.error);
    return result.data;
  }

  app.route({
    method: def.method,
    url: def.path,
    config: { [DECLARED]: true },
    ...(def.bodyLimit ? { bodyLimit: def.bodyLimit } : {}),
    handler: async (request, reply) => {
      const session = await access(request);
      const params: unknown = parse<unknown>(def.params, request.params, false);
      const query: unknown = parse<unknown>(def.query, request.query, false);
      let body: unknown;
      if (bodyKind === 'json') {
        if (!def.body && hasBody(request))
          throw AppError.of('VALIDATION_ERROR', undefined, { message: 'Corps inattendu' });
        body = def.body ? parse<unknown>(def.body, request.body, false) : undefined;
      } else {
        // CSV : chaîne ; binaire : flux brut (taille contrôlée par le module, ex. WP7).
        body = request.body;
      }

      const ctx = {
        actor: session?.actor ?? null,
        body,
        query,
        params,
        ip: request.ip,
        channel,
        request,
        reply,
      } as RouteContext<D>;

      const result = await handler(ctx);
      if (reply.sent) return reply;

      const parsed = def.response.safeParse(result);
      if (!parsed.success) {
        request.log.error({ issues: parsed.error.issues, route: def.path }, 'réponse non conforme');
        throw AppError.of('INTERNAL_ERROR');
      }
      reply.code(successStatus);
      if (successStatus === 204) return reply.send();
      if (isFile) {
        const file = parsed.data as FilePayload;
        const disposition = file.inline ? 'inline' : 'attachment';
        return reply
          .type(file.contentType)
          .header('content-disposition', `${disposition}; filename="${file.filename}"`)
          .send(typeof file.data === 'string' ? file.data : Buffer.from(file.data));
      }
      return reply.type('application/json; charset=utf-8').send(parsed.data);
    },
  });
}
