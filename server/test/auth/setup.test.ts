import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setBackupKeyInitializer } from '../../src/modules/setup/service.js';
import {
  createFileSetupTokenStore,
  createMemorySetupTokenStore,
} from '../../src/modules/setup/setup-token.js';
import {
  auditActions,
  cookieFrom,
  createAuthTestApp,
  ORIGIN,
  type AuthTestApp,
} from './helpers.js';

const TOKEN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const body = (extra: Record<string, unknown> = {}) => ({
  admin: { username: 'docteur', displayName: 'Dr Martin', password: 'cheval agrafe batterie' },
  cabinetName: 'Cabinet des Lilas',
  timezone: 'Europe/Paris',
  createDefaultLocations: true,
  ...extra,
});

let t: AuthTestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

async function app(token: string | null = TOKEN): Promise<AuthTestApp> {
  t = await createAuthTestApp({ auth: { setupTokenStore: createMemorySetupTokenStore(token) } });
  return t;
}

const post = (a: AuthTestApp, payload: unknown, remoteAddress = '127.0.0.1') =>
  a.app.inject({
    method: 'POST',
    url: '/api/v1/setup',
    remoteAddress,
    headers: { origin: ORIGIN },
    payload: payload as Record<string, unknown>,
  });

describe('premier démarrage', () => {
  it('statut puis installation locale sans jeton', async () => {
    const a = await app();
    expect((await a.app.inject({ url: '/api/v1/setup/status' })).json()).toEqual({
      needsSetup: true,
    });
    const res = await post(a, body());
    expect(res.statusCode).toBe(201);
    const out = res.json();
    expect(out.user).toMatchObject({ username: 'docteur', role: 'admin' });
    expect(out.recoveryCode).toMatch(/^[A-Z2-7]{5}(-[A-Z2-7]{5}){4}$/);
    expect(cookieFrom(res)).toBeDefined();

    const me = await a.app.inject({
      url: '/api/v1/auth/me',
      headers: { cookie: cookieFrom(res)! },
    });
    expect(me.json().publicSettings.cabinetName).toBe('Cabinet des Lilas');
    expect(me.json().csrfToken).toBe(out.csrfToken);
    const locs = a.app.deps.read.all<{ name: string; type: string }>(
      'SELECT name, type FROM locations ORDER BY id',
    );
    expect(locs.map((l) => l.type)).toEqual(['salle_soin', 'reserve', 'frigo', 'trousse_visite']);
    expect(auditActions(a).map((x) => x.action)).toEqual(['SETUP_DONE']);
    expect(auditActions(a)[0]!.data_json).not.toContain('cheval');
    expect((await a.app.inject({ url: '/api/v1/setup/status' })).json()).toEqual({
      needsSetup: false,
    });
  });

  it('refuse une 2e installation (409) une fois un compte créé', async () => {
    const a = await app();
    await post(a, body());
    const res = await post(
      a,
      body({ admin: { username: 'pirate', displayName: 'P', password: 'cheval agrafe batterie' } }),
    );
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('SETUP_ALREADY_DONE');
  });

  it('installations simultanées : une seule réussit', async () => {
    const a = await app();
    const [r1, r2] = await Promise.all([post(a, body()), post(a, body())]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([201, 409]);
    expect(a.app.deps.read.get<{ n: number }>('SELECT count(*) AS n FROM users')!.n).toBe(1);
  });

  it('depuis le LAN : jeton exigé, comparé, puis détruit', async () => {
    const a = await app();
    expect((await post(a, body(), '192.168.1.40')).json().error.code).toBe('SETUP_TOKEN_INVALID');
    expect(
      (await post(a, body({ setupToken: 'AAAAAAAAAAAAAAAAAAAAAAAAAA' }), '192.168.1.40'))
        .statusCode,
    ).toBe(403);
    const ok = await post(a, body({ setupToken: TOKEN }), '192.168.1.40');
    expect(ok.statusCode).toBe(201);
    expect(JSON.parse(auditActions(a)[0]!.data_json).viaSetupToken).toBe(true);
  });

  it('sans magasin de jeton, l’installation n’est possible qu’en local', async () => {
    const a = await app(null);
    expect((await post(a, body({ setupToken: TOKEN }), '10.0.0.8')).statusCode).toBe(403);
    expect((await post(a, body())).statusCode).toBe(201);
  });

  it('politique de mot de passe et fuseau validés', async () => {
    const a = await app();
    const weak = await post(
      a,
      body({ admin: { username: 'docteur', displayName: 'D', password: 'docteur12345678' } }),
    );
    expect(weak.statusCode).toBe(422);
    expect(weak.json().error.fields['admin.password']).toBeDefined();
    const cab = await post(
      a,
      body({
        admin: { username: 'docteur', displayName: 'D', password: 'cabinet des lilas 2026' },
      }),
    );
    expect(cab.statusCode).toBe(422);
    const tz = await post(a, body({ timezone: 'Mars/Olympus' }));
    expect(tz.statusCode).toBe(400);
    const extra = await post(a, body({ role: 'admin' }));
    expect(extra.statusCode).toBe(400);
    expect(a.app.deps.read.get<{ n: number }>('SELECT count(*) AS n FROM users')!.n).toBe(0);
  });

  it('sans emplacements par défaut si non demandé', async () => {
    const a = await app();
    await post(a, body({ createDefaultLocations: false }));
    expect(a.app.deps.read.get<{ n: number }>('SELECT count(*) AS n FROM locations')!.n).toBe(0);
  });

  it('cross-origin refusé', async () => {
    const a = await app();
    const res = await a.app.inject({
      method: 'POST',
      url: '/api/v1/setup',
      headers: { origin: 'http://evil.example' },
      payload: body(),
    });
    expect(res.statusCode).toBe(403);
  });

  it('appelle l’initialiseur des clés de sauvegarde (WP7) avec le code renvoyé', async () => {
    const a = await app();
    let seen: string | undefined;
    setBackupKeyInitializer(a.app, () =>
      Promise.resolve({
        recoveryCode: 'ABCDE-FGHIJ-KLMNO-PQRST-UVWXY',
        apply: (tx, userId) => {
          seen = String(userId);
          tx.run("UPDATE settings SET value_json = '\"pk\"' WHERE key = 'backup.publicKey'");
        },
      }),
    );
    const res = await post(a, body());
    expect(res.json().recoveryCode).toBe('ABCDE-FGHIJ-KLMNO-PQRST-UVWXY');
    expect(seen).toBe(String(res.json().user.id));
    expect(
      a.app.deps.read.get<{ v: string }>(
        "SELECT value_json AS v FROM settings WHERE key = 'backup.publicKey'",
      )!.v,
    ).toBe('"pk"');
  });
});

describe('jeton d’installation sur disque', () => {
  it('crée (0600), relit, consomme', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gs-setup-'));
    try {
      const store = createFileSetupTokenStore(dir);
      expect(store.read()).toBeNull();
      const token = store.ensure();
      expect(token).toMatch(/^[A-Z2-7]{26}$/);
      expect(store.ensure()).toBe(token);
      expect(readFileSync(store.path, 'utf8').trim()).toBe(token);
      if (process.platform !== 'win32') expect(statSync(store.path).mode & 0o777).toBe(0o600);
      store.consume();
      expect(existsSync(store.path)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
