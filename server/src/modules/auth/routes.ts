/**
 * Routes WP1 : installation, authentification et comptes. Une seule entrée dans
 * `modules/index.ts` (`registerAuthModules`).
 */
import type { FastifyInstance } from 'fastify';
import { routes } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import { AppError } from '../../errors.js';
import { sha256Hex } from '../../crypto/tokens.js';
import { registerRoute } from '../../http/register-route.js';
import { getAuthRuntime } from '../../http/security.js';
import { clearSessionCookie, readSessionToken, sessionCookie } from '../../http/session.js';
import { registerSetupRoutes } from '../setup/routes.js';
import { registerUserRoutes } from '../users/routes.js';
import { createAuthService, requestMeta } from './service.js';

export function registerAuthRoutes(app: FastifyInstance, deps: AppDeps): void {
  const rt = getAuthRuntime(app);
  const auth = createAuthService(deps, rt);

  registerRoute(app, routes.login, async ({ body, request, reply }) => {
    const presented = readSessionToken(request);
    const out = await auth.login(
      body,
      requestMeta(request),
      presented ? sha256Hex(presented) : null,
    );
    reply.header('set-cookie', sessionCookie(out.session.token));
    return {
      user: out.user,
      csrfToken: out.session.csrfToken,
      mustChangePassword: out.mustChangePassword,
    };
  });

  registerRoute(app, routes.logout, ({ actor, request, reply }) => {
    auth.logout(actor, requestMeta(request));
    reply.header('set-cookie', clearSessionCookie());
    return undefined;
  });

  registerRoute(app, routes.me, ({ actor, request }) => {
    const session = rt.resolve(request);
    if (!session) throw AppError.of('UNAUTHENTICATED');
    return auth.me(actor, session.csrfToken);
  });

  registerRoute(app, routes.changePassword, async ({ actor, body, request, reply }) => {
    const limiter = rt.limiters.passwordChange;
    if (limiter) {
      const decision = limiter.hit(`user:${actor.userId}`);
      if (!decision.allowed) {
        reply.header('retry-after', String(decision.retryAfterSec));
        throw AppError.of('RATE_LIMITED');
      }
    }
    const session = await auth.changePassword(actor, body, requestMeta(request));
    reply.header('set-cookie', sessionCookie(session.token));
    return undefined;
  });
}

export function registerAuthModules(app: FastifyInstance, deps: AppDeps): void {
  registerSetupRoutes(app, deps);
  registerAuthRoutes(app, deps);
  registerUserRoutes(app, deps);
}
