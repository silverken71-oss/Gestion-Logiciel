import type { FastifyInstance } from 'fastify';
import { routes } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import { registerRoute } from '../../http/register-route.js';
import { getAuthRuntime } from '../../http/security.js';
import { sessionCookie } from '../../http/session.js';
import { requestMeta } from '../auth/service.js';
import { createSetupService } from './service.js';

export function registerSetupRoutes(app: FastifyInstance, deps: AppDeps): void {
  const setup = createSetupService(app, deps, getAuthRuntime(app));

  registerRoute(app, routes.setupStatus, () => ({ needsSetup: setup.needsSetup() }));

  registerRoute(app, routes.setup, async ({ body, request, reply, channel }) => {
    const out = await setup.setup(body, requestMeta(request), channel);
    reply.header('set-cookie', sessionCookie(out.session.token));
    return { user: out.user, csrfToken: out.session.csrfToken, recoveryCode: out.recoveryCode };
  });
}
