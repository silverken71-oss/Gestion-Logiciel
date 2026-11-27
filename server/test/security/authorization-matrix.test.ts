/**
 * Matrice d'autorisation GÉNÉRÉE depuis `shared/contracts/routes.ts` (§8, EF-91) avec la sécurité
 * réelle (sessions en base, CSRF/Origin) : anonyme / utilisateur / admin / compte désactivé /
 * mot de passe à changer → code attendu. Les routes des autres lots sont remplacées par un handler
 * sentinelle (409) : seul le contrôle d'accès est observé.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { InjectOptions } from 'fastify';
import { ROUTE_LIST, routes, type AnyRouteDef } from '@gestion-stock/shared';
import { AppError } from '../../src/errors.js';
import { registerRoute } from '../../src/http/register-route.js';
import { getAuthRuntime } from '../../src/http/security.js';
import { SESSION_COOKIE } from '../../src/http/session.js';
import { registerAuthModules } from '../../src/modules/auth/routes.js';
import type { ModuleRegistrar } from '../../src/modules/index.js';
import { createAuthTestApp, ORIGIN, type AuthTestApp } from '../auth/helpers.js';

const WP1_ROUTES = new Set<AnyRouteDef>([
  routes.health,
  routes.setupStatus,
  routes.setup,
  routes.login,
  routes.logout,
  routes.me,
  routes.changePassword,
  routes.listUsers,
  routes.createUser,
  routes.updateUser,
  routes.resetUserPassword,
  routes.unlockUser,
  routes.anonymizeUser,
  routes.exportUser,
]);

const sentinels: ModuleRegistrar = (app) => {
  for (const def of Object.values(routes) as AnyRouteDef[]) {
    if (WP1_ROUTES.has(def)) continue;
    registerRoute(app, def, () => {
      throw AppError.of('CONFLICT');
    });
  }
};

type Role = 'anonyme' | 'user' | 'admin' | 'désactivé' | 'mdp-à-changer';
const ROLES: Role[] = ['anonyme', 'user', 'admin', 'désactivé', 'mdp-à-changer'];

interface Case {
  name: string;
  def: AnyRouteDef;
  url: string;
  params: Record<string, string>;
}

function cases(): Case[] {
  const out: Case[] = [];
  for (const def of ROUTE_LIST) {
    const reports = def.path.includes(':report') ? ['stock', 'movements'] : [undefined];
    for (const report of reports) {
      const params: Record<string, string> = {};
      const url = def.path.replace(/:([A-Za-z]+)/g, (_m, k: string) => {
        const v =
          k === 'report'
            ? report!
            : k === 'name'
              ? 'gs-20261127-023000.gsbak'
              : k === 'stagingId'
                ? 'abcdefghijklmnop'
                : '999';
        params[k] = v;
        return v;
      });
      out.push({ name: `${def.method} ${url}`, def, url, params });
    }
  }
  return out;
}

function expected(c: Case, role: Role): number | 'pass' {
  const { def } = c;
  if (def.access === 'public') return 'pass';
  if (role === 'anonyme' || role === 'désactivé') return 401;
  const needsAdmin = def.access === 'admin' || (def.adminWhen?.(c.params) ?? false);
  if (needsAdmin && role !== 'admin') return 403;
  if (role === 'mdp-à-changer' && def.allowWhenPasswordChangeRequired !== true) return 403;
  return 'pass';
}

let t: AuthTestApp;
const userIds: Partial<Record<Role, number>> = {};

beforeAll(async () => {
  t = await createAuthTestApp({ modules: [registerAuthModules, sentinels] });
  userIds.user = await t.createUser({ username: 'utilisateur' });
  userIds.admin = await t.createUser({ username: 'administrateur', role: 'admin' });
  userIds['désactivé'] = await t.createUser({ username: 'desactive', role: 'admin' });
  userIds['mdp-à-changer'] = await t.createUser({ username: 'achanger', mustChangePassword: true });
});
afterAll(async () => {
  await t.close();
});

function freshSession(role: Role): { cookie: string; csrf: string } | null {
  const id = userIds[role];
  if (id === undefined) return null;
  const rt = getAuthRuntime(t.app);
  const s = t.app.deps.withTx((tx) => rt.sessions.create(tx, id, { ip: '127.0.0.1' }));
  if (role === 'désactivé') {
    // Compte désactivé après l'ouverture de la session (cas de course).
    t.app.deps.withTx((tx) => tx.run('UPDATE users SET is_active = 0 WHERE id = ?', [id]));
  }
  return { cookie: `${SESSION_COOKIE}=${s.token}`, csrf: s.csrfToken };
}

function bodyFor(def: AnyRouteDef): Pick<InjectOptions, 'payload'> & { type?: string } {
  if (def.method === 'GET') return {};
  if (def.bodyKind === 'csv') return { payload: 'nom;categorie\n', type: 'text/csv' };
  if (def.bodyKind === 'binary')
    return { payload: Buffer.from('GSBAK1'), type: 'application/octet-stream' };
  return { payload: {}, type: 'application/json' };
}

describe('matrice d’autorisation générée depuis routes.ts', () => {
  const all = cases();

  it('couvre toutes les routes du contrat', () => {
    expect(new Set(all.map((c) => c.def)).size).toBe(ROUTE_LIST.length);
  });

  for (const c of all) {
    for (const role of ROLES) {
      const exp = expected(c, role);
      it(`${c.name} · ${role} → ${exp === 'pass' ? 'accès' : exp}`, async () => {
        const s = freshSession(role);
        const b = bodyFor(c.def);
        const res = await t.app.inject({
          method: c.def.method,
          url: c.url,
          headers: {
            ...(c.def.method !== 'GET' ? { origin: ORIGIN } : {}),
            ...(s ? { cookie: s.cookie, 'x-csrf-token': s.csrf } : {}),
            ...(b.type ? { 'content-type': b.type } : {}),
          },
          ...(b.payload !== undefined ? { payload: b.payload } : {}),
        });
        if (role === 'désactivé')
          t.app.deps.withTx((tx) =>
            tx.run('UPDATE users SET is_active = 1 WHERE id = ?', [userIds[role]!]),
          );
        if (exp === 'pass') {
          expect([401, 403]).not.toContain(res.statusCode);
        } else {
          expect(res.statusCode).toBe(exp);
          if (
            exp === 403 &&
            role === 'mdp-à-changer' &&
            c.def.access !== 'admin' &&
            !c.def.adminWhen?.(c.params)
          )
            expect(res.json().error.code).toBe('PASSWORD_CHANGE_REQUIRED');
        }
      });
    }
  }
});
