import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ROUTE_LIST, routes, type AnyRouteDef } from '@gestion-stock/shared';
import { AppError } from '../../src/errors.js';
import { registerRoute } from '../../src/http/register-route.js';
import type { ModuleRegistrar } from '../../src/modules/index.js';
import { createTestApp, type TestApp } from '../helpers/test-app.js';

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

/** Valeurs d'exemple pour les paramètres de chemin (le contrôle d'accès précède la validation). */
function samplePath(def: AnyRouteDef, report = 'stock'): string {
  return def.path
    .replace(':report', report)
    .replace(':name', 'gs-20261127-023000.gsbak')
    .replace(':stagingId', 'abcdefghijklmnop')
    .replace(/:[A-Za-z]+/g, '1');
}

/** Enregistre toutes les routes avec un handler sentinelle (409) : seul l'accès est observé. */
const allRoutesSentinel: ModuleRegistrar = (app) => {
  for (const def of Object.values(routes) as AnyRouteDef[]) {
    if (def === routes.health) continue;
    registerRoute(app, def, () => {
      throw AppError.of('CONFLICT');
    });
  }
};

const NON_PUBLIC = ROUTE_LIST.filter((r) => r.access !== 'public');

describe('registre des routes : refus par défaut', () => {
  it('refuse une route absente de routes.ts', async () => {
    const undeclared = {
      method: 'GET',
      path: '/api/v1/secret',
      access: 'public',
      response: z.object({}),
    } as const;
    await expect(
      createTestApp({ modules: [(app) => registerRoute(app, undeclared, () => ({}))] }),
    ).rejects.toThrow(/absente de shared\/contracts\/routes\.ts/);
  });

  it('refuse une route Fastify ajoutée hors registre', async () => {
    const bypass: ModuleRegistrar = (app: FastifyInstance) => {
      app.get('/api/v1/porte-derobee', () => ({ ok: true }));
    };
    await expect(createTestApp({ modules: [bypass] })).rejects.toThrow(/hors registre/);
  });

  it('refuse une déclaration sans accès valide', async () => {
    const def = routes.alertSummary as { access: string };
    const original = def.access;
    def.access = 'everyone';
    try {
      await expect(
        createTestApp({
          modules: [
            (app) =>
              registerRoute(app, routes.alertSummary, () => ({
                critical: 0,
                warning: 0,
                info: 0,
                byType: {},
              })),
          ],
        }),
      ).rejects.toThrow(/sans accès valide/);
    } finally {
      def.access = original;
    }
  });

  it('chaque route du contrat a un accès et un chemin uniques', () => {
    const keys = ROUTE_LIST.map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const r of ROUTE_LIST) {
      expect(['public', 'auth', 'admin']).toContain(r.access);
      expect(r.remote ?? false).toBe(false);
    }
  });

  it('une URL inconnue renvoie 404 au format d’erreur standard', async () => {
    t = await createTestApp();
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/inconnu' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: expect.any(String) } });
  });
});

describe('matrice d’autorisation générée depuis routes.ts', () => {
  it('anonyme → 401 sur toute route non publique', async () => {
    t = await createTestApp({ modules: [allRoutesSentinel] });
    t.asUser(null);
    for (const def of NON_PUBLIC) {
      const res = await t.app.inject({ method: def.method, url: samplePath(def) });
      expect(res.statusCode, `${def.method} ${def.path}`).toBe(401);
    }
  });

  it('compte désactivé → 401', async () => {
    t = await createTestApp({ modules: [allRoutesSentinel] });
    t.asUser({ userId: 1, role: 'admin', isActive: false });
    for (const def of NON_PUBLIC) {
      const res = await t.app.inject({ method: def.method, url: samplePath(def) });
      expect(res.statusCode, `${def.method} ${def.path}`).toBe(401);
    }
  });

  it('utilisateur → 403 sur les routes admin (et exports réservés), accès ailleurs', async () => {
    t = await createTestApp({ modules: [allRoutesSentinel] });
    t.asUser({ userId: 2, role: 'user' });
    for (const def of NON_PUBLIC) {
      const res = await t.app.inject({ method: def.method, url: samplePath(def) });
      if (def.access === 'admin') expect(res.json().error.code, def.path).toBe('FORBIDDEN');
      else expect([400, 409, 415], `${def.method} ${def.path}`).toContain(res.statusCode);
    }
    for (const report of ['movements', 'audit']) {
      const res = await t.app.inject({
        method: 'GET',
        url: samplePath(routes.exportReport, report),
      });
      expect(res.statusCode).toBe(403);
    }
  });

  it('admin → jamais 401/403', async () => {
    t = await createTestApp({ modules: [allRoutesSentinel] });
    t.asUser({ userId: 1, role: 'admin' });
    for (const def of NON_PUBLIC) {
      const res = await t.app.inject({ method: def.method, url: samplePath(def, 'audit') });
      expect([400, 409, 415], `${def.method} ${def.path}`).toContain(res.statusCode);
    }
  });

  it('mot de passe à changer → 403 sauf me / password / logout', async () => {
    t = await createTestApp({ modules: [allRoutesSentinel] });
    t.asUser({ userId: 1, role: 'admin', mustChangePassword: true });
    const allowed = new Set<string>(['me', 'changePassword', 'logout']);
    for (const def of NON_PUBLIC) {
      const res = await t.app.inject({ method: def.method, url: samplePath(def) });
      if (allowed.has(def.name)) expect(res.statusCode, def.path).not.toBe(403);
      else expect(res.json().error.code, def.path).toBe('PASSWORD_CHANGE_REQUIRED');
    }
  });

  it('canal distant → 403 LOCAL_ONLY partout (remote: false par défaut)', async () => {
    t = await createTestApp({ channel: 'remote', modules: [allRoutesSentinel] });
    t.asUser({ userId: 1, role: 'admin' });
    for (const def of ROUTE_LIST) {
      const res = await t.app.inject({ method: def.method, url: samplePath(def) });
      expect(res.statusCode, def.path).toBe(403);
      expect(res.json().error.code).toBe('LOCAL_ONLY');
    }
  });
});

describe('validation et réponses', () => {
  it('route publique /health', async () => {
    t = await createTestApp();
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers.server).toBeUndefined();
  });

  it('refuse les clés inconnues (400 + fields) et les query inattendues', async () => {
    t = await createTestApp({
      modules: [
        (app) => registerRoute(app, routes.previewExit, () => ({ available: 0, allocation: [] })),
      ],
    });
    t.asUser({ userId: 1, role: 'user' });
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/movements/exits/preview',
      payload: { productId: 1, locationId: 1, quantity: 1, sql: '1; DROP TABLE users' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({
      code: 'VALIDATION_ERROR',
      fields: { sql: expect.any(String) },
    });
    const ok = await t.app.inject({
      method: 'POST',
      url: '/api/v1/movements/exits/preview',
      payload: { productId: 1, locationId: 1, quantity: 1 },
    });
    expect(ok.statusCode).toBe(200);
  });

  it('refuse un corps non JSON (415) et un JSON invalide (400)', async () => {
    t = await createTestApp({
      modules: [
        (app) => registerRoute(app, routes.previewExit, () => ({ available: 0, allocation: [] })),
      ],
    });
    t.asUser({ userId: 1, role: 'user' });
    const plain = await t.app.inject({
      method: 'POST',
      url: '/api/v1/movements/exits/preview',
      headers: { 'content-type': 'text/plain' },
      payload: 'productId=1',
    });
    expect(plain.statusCode).toBe(415);
    const csv = await t.app.inject({
      method: 'POST',
      url: '/api/v1/movements/exits/preview',
      headers: { 'content-type': 'text/csv' },
      payload: 'a;b',
    });
    expect(csv.statusCode).toBe(415);
    const bad = await t.app.inject({
      method: 'POST',
      url: '/api/v1/movements/exits/preview',
      headers: { 'content-type': 'application/json' },
      payload: '{"productId":',
    });
    expect(bad.statusCode).toBe(400);
    const proto = await t.app.inject({
      method: 'POST',
      url: '/api/v1/movements/exits/preview',
      headers: { 'content-type': 'application/json' },
      payload: '{"__proto__":{"admin":true},"productId":1,"locationId":1,"quantity":1}',
    });
    expect(proto.statusCode).toBe(400);
  });

  it('refuse un corps trop volumineux (413)', async () => {
    t = await createTestApp({
      modules: [
        (app) => registerRoute(app, routes.previewExit, () => ({ available: 0, allocation: [] })),
      ],
    });
    t.asUser({ userId: 1, role: 'user' });
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/movements/exits/preview',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ x: 'a'.repeat(70 * 1024) }),
    });
    expect(res.statusCode).toBe(413);
  });

  it('filtre la réponse par son schéma (aucune fuite de champ)', async () => {
    t = await createTestApp({
      modules: [
        (app) =>
          registerRoute(app, routes.listUsers, () => [
            {
              id: 1,
              username: 'admin',
              displayName: 'Admin',
              role: 'admin',
              isActive: true,
              isAnonymized: false,
              mustChangePassword: false,
              lockedUntil: null,
              lastLoginAt: null,
              createdAt: '2026-11-27T08:00:00.000Z',
              password_hash: '$scrypt$fuite',
            } as never,
          ]),
      ],
    });
    t.asUser({ userId: 1, role: 'admin' });
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/users' });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('scrypt');
  });

  it('une erreur interne ne révèle ni message ni pile', async () => {
    t = await createTestApp({
      modules: [
        (app) =>
          registerRoute(app, routes.alertSummary, () => {
            throw new Error('SELECT * FROM users -- détail interne');
          }),
      ],
    });
    t.asUser({ userId: 1, role: 'user' });
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/alerts/summary' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe('INTERNAL_ERROR');
    expect(res.body).not.toMatch(/SELECT|users|at /);
  });

  it('204 sans corps et AppError métier transmise', async () => {
    t = await createTestApp({
      modules: [
        (app) => registerRoute(app, routes.unlockUser, () => undefined),
        (app) =>
          registerRoute(app, routes.createExit, () => {
            throw AppError.of('STOCK_INSUFFICIENT', { available: 3 });
          }),
      ],
    });
    t.asUser({ userId: 1, role: 'admin' });
    const unlock = await t.app.inject({ method: 'POST', url: '/api/v1/users/5/unlock' });
    expect(unlock.statusCode).toBe(204);
    expect(unlock.body).toBe('');
    const exit = await t.app.inject({
      method: 'POST',
      url: '/api/v1/movements/exits',
      payload: {
        operationId: '3f1c2a4e-8b7d-4c3a-9e2f-1a2b3c4d5e6f',
        productId: 1,
        locationId: 1,
        quantity: 4,
        reason: 'SOIN',
      },
    });
    expect(exit.statusCode).toBe(409);
    expect(exit.json()).toEqual({
      error: {
        code: 'STOCK_INSUFFICIENT',
        message: 'Stock insuffisant : 3 disponibles',
        details: { available: 3 },
      },
    });
  });
});
