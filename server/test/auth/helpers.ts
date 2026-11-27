/**
 * Application de test avec la sécurité RÉELLE de WP1 (sessions, CSRF/Origin, gardes, limiteurs).
 * scrypt allégé (ln=10) pour la vitesse ; les paramètres de production sont testés à part.
 */
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import type { Role } from '@gestion-stock/shared';
import { buildApp, type BuildAppOptions } from '../../src/app.js';
import { Keystore } from '../../src/crypto/keystore.js';
import type { PasswordHasher } from '../../src/crypto/password.js';
import { getAuthRuntime, type AuthOptions } from '../../src/http/security.js';
import { SESSION_COOKIE } from '../../src/http/session.js';
import { createFakeClock, type FakeClock } from '../helpers/clock.js';
import { createTestDb, type TestDb } from '../helpers/test-db.js';

export const FAST_SCRYPT = { ln: 10, r: 8, p: 1 };
export const ORIGIN = 'http://localhost';
export const PASSWORD = 'cheval agrafe batterie';

export interface AuthTestApp {
  app: FastifyInstance;
  clock: FakeClock;
  testDb: TestDb;
  hasher: PasswordHasher;
  createUser(u: {
    username: string;
    role?: Role;
    password?: string;
    mustChangePassword?: boolean;
    isActive?: boolean;
  }): Promise<number>;
  login(username: string, password?: string): Promise<Client>;
  request(opts: InjectOptions & { session?: Client | null }): Promise<LightMyRequestResponse>;
  close(): Promise<void>;
}

export interface Client {
  cookie: string;
  token: string;
  csrf: string;
}

export function cookieFrom(res: LightMyRequestResponse): string | undefined {
  const header = res.headers['set-cookie'];
  const list = Array.isArray(header) ? header : header ? [header] : [];
  const c = list.find((h) => h.startsWith(`${SESSION_COOKIE}=`));
  return c?.split(';', 1)[0];
}

export async function createAuthTestApp(
  options: { auth?: AuthOptions } & Partial<
    Omit<BuildAppOptions, 'db' | 'keystore' | 'clock'>
  > = {},
): Promise<AuthTestApp> {
  const testDb = createTestDb();
  const clock = createFakeClock();
  const app = await buildApp({
    logger: false,
    ...options,
    db: testDb.db,
    keystore: Keystore.random(),
    clock,
    auth: {
      allowedHosts: ['localhost', '127.0.0.1', 'gestion.local'],
      password: { params: FAST_SCRYPT },
      ...options.auth,
      rateLimits: { global: null, ...options.auth?.rateLimits },
    },
  });
  const hasher = getAuthRuntime(app).hasher;

  const t: AuthTestApp = {
    app,
    clock,
    testDb,
    hasher,
    async createUser(u) {
      const hash = await hasher.hash(u.password ?? PASSWORD);
      const ts = clock.now().toISOString();
      return app.deps.withTx(
        (tx) =>
          tx.run(
            `INSERT INTO users (username, display_name, role, password_hash, must_change_password, is_active,
               password_changed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              u.username,
              `Nom ${u.username}`,
              u.role ?? 'user',
              hash,
              u.mustChangePassword ? 1 : 0,
              u.isActive === false ? 0 : 1,
              ts,
              ts,
              ts,
            ],
          ).lastInsertRowid,
      );
    },
    async login(username, password = PASSWORD) {
      const res = await t.request({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username, password },
      });
      if (res.statusCode !== 200) throw new Error(`login ${res.statusCode} ${res.body}`);
      const cookie = cookieFrom(res)!;
      return { cookie, token: cookie.split('=')[1]!, csrf: res.json().csrfToken as string };
    },
    request({ session, headers, ...opts }) {
      const unsafe = opts.method !== undefined && opts.method !== 'GET';
      return app.inject({
        ...opts,
        headers: {
          ...(unsafe ? { origin: ORIGIN } : {}),
          ...(session ? { cookie: session.cookie } : {}),
          ...(session && unsafe ? { 'x-csrf-token': session.csrf } : {}),
          ...headers,
        },
      });
    },
    async close() {
      await app.close();
      testDb.cleanup();
    },
  };
  return t;
}

export function auditActions(
  t: AuthTestApp,
): { action: string; data_json: string; user_id: number | null }[] {
  return t.app.deps.read.all('SELECT action, data_json, user_id FROM audit_log ORDER BY id');
}
