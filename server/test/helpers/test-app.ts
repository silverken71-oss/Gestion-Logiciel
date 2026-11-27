/**
 * Application de test (§8) : base temporaire migrée, keystore éphémère, horloge injectable,
 * sessions simulées. Usage :
 *
 *   const t = await createTestApp();
 *   t.asUser({ userId: 1, role: 'admin' });
 *   const res = await t.app.inject({ method: 'GET', url: '/api/v1/health' });
 *   await t.close();
 *
 * `t.smtp` : SMTP factice en mémoire (messages reçus, panne simulée) — aucun paquet réseau.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Role } from '@gestion-stock/shared';
import { buildApp, type AppDeps, type BuildAppOptions } from '../../src/app.js';
import { Keystore } from '../../src/crypto/keystore.js';
import type { SecurityHooks, SessionInfo } from '../../src/http/register-route.js';
import { createFakeClock, type FakeClock } from './clock.js';
import { createTestDb, type TestDb } from './test-db.js';
import { createFakeSmtp, type FakeSmtp } from './smtp.js';

export interface TestSession {
  userId: number;
  role: Role;
  isActive?: boolean;
  mustChangePassword?: boolean;
}

export interface TestApp {
  app: FastifyInstance;
  deps: AppDeps;
  clock: FakeClock;
  testDb: TestDb;
  smtp: FakeSmtp;
  /** Simule une session pour les requêtes suivantes (`null` = anonyme). */
  asUser(session: TestSession | null): void;
  close(): Promise<void>;
}

export interface TestAppOptions extends Partial<
  Omit<BuildAppOptions, 'db' | 'keystore' | 'clock'>
> {
  clock?: FakeClock;
  /** Résolveur de session réel (WP1) à la place de la session simulée. */
  security?: SecurityHooks;
}

export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const testDb = createTestDb();
  const clock = options.clock ?? createFakeClock();
  const smtp = createFakeSmtp();
  let current: TestSession | null = null;

  const fakeSecurity: SecurityHooks = {
    resolveSession: (_req: FastifyRequest): SessionInfo | null =>
      current && {
        actor: { userId: current.userId, role: current.role, sessionId: `test-${current.userId}` },
        isActive: current.isActive ?? true,
        mustChangePassword: current.mustChangePassword ?? false,
      },
  };

  const app = await buildApp({
    logger: false,
    mailSender: smtp.sender,
    ...options,
    // Horloge figée : la limite globale par IP (300/min) bloquerait les longues suites de tests.
    auth: { ...options.auth, rateLimits: { global: null, ...options.auth?.rateLimits } },
    db: testDb.db,
    keystore: Keystore.random(),
    clock,
    security: options.security ?? fakeSecurity,
  });

  return {
    app,
    deps: app.deps,
    clock,
    testDb,
    smtp,
    asUser(session) {
      current = session;
    },
    async close() {
      await app.close();
      testDb.cleanup();
    },
  };
}
