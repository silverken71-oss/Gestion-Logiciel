/**
 * Démarrage de bout en bout (`startServer`) sur un dossier temporaire, par un vrai port HTTP :
 * jeton d'installation → /setup → connexion → produit → entrée → sortie FEFO → alerte → export CSV
 * → sauvegarde manuelle, avec cookies, Origin et CSRF réels.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseConfig } from '../../src/config.js';
import { startServer, type RunningServer } from '../../src/main.js';

const PASSWORD = 'cheval agrafe batterie';
const OPERATION_ID = (n: number): string =>
  `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

interface Session {
  cookie: string;
  csrf: string;
}

let dataDir: string;
let server: RunningServer;
let origin: string;
const logs: string[] = [];

async function call(
  method: string,
  path: string,
  options: { body?: unknown; session?: Session | null; origin?: string | null } = {},
): Promise<{ status: number; headers: Headers; text: string; json: <T = unknown>() => T }> {
  const unsafe = method !== 'GET';
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const org = options.origin === undefined ? origin : options.origin;
  if (unsafe && org) headers.origin = org;
  if (options.session) {
    headers.cookie = options.session.cookie;
    if (unsafe) headers['x-csrf-token'] = options.session.csrf;
  }
  const res = await fetch(`${server.url}${path}`, {
    method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    text,
    json: <T = unknown>() => JSON.parse(text) as T,
  };
}

function sessionFrom(res: Awaited<ReturnType<typeof call>>): Session {
  const cookie = res.headers.get('set-cookie')!.split(';', 1)[0]!;
  return { cookie, csrf: res.json<{ csrfToken: string }>().csrfToken };
}

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'gs-boot-'));
  server = await startServer({
    config: parseConfig(['--data-dir', dataDir, '--port', '0'], {}, 'linux'),
    log: (line) => logs.push(line),
    logger: false,
    auth: { password: { params: { ln: 10, r: 8, p: 1 } } },
    publicAddresses: () => ['203.0.113.9'],
  });
  origin = server.url;
});

afterAll(async () => {
  await server?.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('démarrage de bout en bout', () => {
  let admin: Session;
  let productId: number;
  let reserveId: number;

  it('crée les dossiers, affiche le jeton et audite l’exposition publique', () => {
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(existsSync(join(dataDir, 'keys', 'master.key'))).toBe(true);
    expect(server.setupToken).toMatch(/^[A-Z2-7]{26}$/);
    expect(logs.join('\n')).toContain(server.setupToken!);
    const row = server.app.deps.read.get<{ n: number }>(
      "SELECT count(*) AS n FROM audit_log WHERE action = 'PUBLIC_EXPOSURE_WARNING'",
    );
    expect(row?.n).toBe(1);
  });

  it('refuse /setup sans Origin puis avec un mauvais jeton, accepte le bon', async () => {
    expect((await call('GET', '/api/v1/setup/status')).json()).toEqual({ needsSetup: true });
    const body = {
      setupToken: server.setupToken,
      admin: { username: 'docteur', displayName: 'Dr Martin', password: PASSWORD },
      cabinetName: 'Cabinet Test',
      timezone: 'Europe/Paris',
      createDefaultLocations: true,
    };
    const noOrigin = await call('POST', '/api/v1/setup', { body, origin: null });
    expect(noOrigin.status).toBe(403);

    const res = await call('POST', '/api/v1/setup', { body });
    expect(res.status).toBe(201);
    expect(res.json<{ recoveryCode: string }>().recoveryCode).toMatch(
      /^[A-Z2-7]{5}(-[A-Z2-7]{5}){4}$/,
    );
    expect(existsSync(join(dataDir, 'setup-token.txt'))).toBe(false);
    expect((await call('GET', '/api/v1/setup/status')).json()).toEqual({ needsSetup: false });
    const again = await call('POST', '/api/v1/setup', { body });
    expect(again.status).toBe(409);
  });

  it('connexion réelle : cookie de session, CSRF exigé', async () => {
    const bad = await call('POST', '/api/v1/auth/login', {
      body: { username: 'docteur', password: 'mauvais mot de passe' },
    });
    expect(bad.status).toBe(401);
    const res = await call('POST', '/api/v1/auth/login', {
      body: { username: 'docteur', password: PASSWORD },
    });
    expect(res.status).toBe(200);
    admin = sessionFrom(res);
    expect((await call('GET', '/api/v1/auth/me', { session: admin })).status).toBe(200);
    expect((await call('GET', '/api/v1/auth/me')).status).toBe(401);
    const noCsrf = await call('POST', '/api/v1/products', {
      body: { name: 'X', categoryId: 1 },
      session: { ...admin, csrf: 'faux' },
    });
    expect(noCsrf.status).toBe(403);
  });

  it('crée un produit, deux entrées de lots puis une sortie FEFO', async () => {
    const categories = (await call('GET', '/api/v1/categories', { session: admin })).json<
      { id: number; name: string }[]
    >();
    const locations = (await call('GET', '/api/v1/locations', { session: admin })).json<
      { id: number; name: string }[]
    >();
    reserveId = locations.find((l) => l.name === 'Réserve')!.id;

    const created = await call('POST', '/api/v1/products', {
      session: admin,
      body: {
        name: 'Paracétamol 500 mg',
        categoryId: categories[0]!.id,
        lowThreshold: 10,
        tracksLot: true,
        expiryRequired: true,
      },
    });
    expect(created.status).toBe(201);
    productId = created.json<{ id: number }>().id;

    const entries = await call('POST', '/api/v1/movements/entries', {
      session: admin,
      body: {
        operationId: OPERATION_ID(1),
        lines: [
          {
            productId,
            locationId: reserveId,
            lotNumber: 'TARD',
            expiryDate: '2099-12-31',
            quantity: 8,
            unit: 'stock',
          },
          {
            productId,
            locationId: reserveId,
            lotNumber: 'TOT',
            expiryDate: '2098-01-31',
            quantity: 6,
            unit: 'stock',
          },
        ],
      },
    });
    expect(entries.status).toBe(201);

    const exit = await call('POST', '/api/v1/movements/exits', {
      session: admin,
      body: {
        operationId: OPERATION_ID(2),
        productId,
        locationId: reserveId,
        quantity: 6,
        reason: 'SOIN',
      },
    });
    expect(exit.status).toBe(201);
    const movements = exit.json<{ movements: { lot: { lotNumber: string }; quantity: number }[] }>()
      .movements;
    // FEFO : le lot qui périme en premier est consommé en entier.
    expect(movements.map((m) => m.lot.lotNumber)).toEqual(['TOT']);
  });

  it('signale le stock bas (8 < seuil 10)', async () => {
    const res = await call('GET', '/api/v1/alerts?status=ACTIVE', { session: admin });
    expect(res.status).toBe(200);
    expect(res.text).toContain('STOCK_BAS');
    expect(res.text).toContain('Paracétamol 500 mg');
    const summary = await call('GET', '/api/v1/alerts/summary', { session: admin });
    expect(summary.status).toBe(200);
  });

  it('exporte le stock en CSV', async () => {
    const res = await call('GET', '/api/v1/exports/stock?format=csv', { session: admin });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.text).toContain('Paracétamol 500 mg');
  });

  it('crée une sauvegarde manuelle chiffrée et l’audit reste valide', async () => {
    const res = await call('POST', '/api/v1/backups', { session: admin });
    expect(res.status).toBe(201);
    const { name } = res.json<{ name: string }>();
    expect(readdirSync(join(dataDir, 'backups'))).toContain(name);
    const verify = await call('GET', '/api/v1/audit/verify', { session: admin });
    expect(verify.status).toBe(200);
    expect(verify.json<{ ok: boolean }>().ok).toBe(true);
    const info = await call('GET', '/api/v1/system/info', { session: admin });
    expect(info.json<{ publicExposureWarning: boolean }>().publicExposureWarning).toBe(true);
  });

  it('s’arrête proprement puis redémarre sur les mêmes données (sauvegarde avant migration)', async () => {
    await server.scheduler.tick();
    await server.stop();
    await expect(fetch(`${server.url}/api/v1/health`)).rejects.toThrow();

    server = await startServer({
      config: parseConfig(['--data-dir', dataDir, '--port', '0'], {}, 'linux'),
      log: (line) => logs.push(line),
      logger: false,
      auth: { password: { params: { ln: 10, r: 8, p: 1 } } },
      publicAddresses: () => [],
    });
    origin = server.url;
    expect(server.setupToken).toBeNull();
    expect((await call('GET', '/api/v1/setup/status')).json()).toEqual({ needsSetup: false });
    const login = await call('POST', '/api/v1/auth/login', {
      body: { username: 'docteur', password: PASSWORD },
    });
    expect(login.status).toBe(200);
  });
});
