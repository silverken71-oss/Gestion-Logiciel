import { describe, expect, it, vi } from 'vitest';
import { ApiClient, buildPath, buildQuery, filenameFromDisposition } from './client.js';
import { ApiError, messageForCode, parseErrorBody } from './errors.js';

interface Call {
  url: string;
  init: RequestInit;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function fakeFetch(...responses: Array<Response | Error>) {
  const calls: Call[] = [];
  const queue = [...responses];
  const fn = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: typeof url === 'string' ? url : url instanceof URL ? url.href : url.url,
      init: init ?? {},
    });
    const next = queue.shift();
    if (!next) return Promise.reject(new Error('aucune réponse prévue'));
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

const header = (call: Call, name: string): string | undefined =>
  (call.init.headers as Record<string, string> | undefined)?.[name];

const user = { id: 1, username: 'dr.martin', displayName: 'Dr Martin', role: 'admin' };

describe('ApiClient — GET conditionnel', () => {
  it('envoie If-None-Match et traite 304 sans erreur', async () => {
    const { fn, calls } = fakeFetch(new Response(null, { status: 304 }));
    const client = new ApiClient({ fetch: fn });
    await expect(client.callConditional('offlineSnapshot', '"v1"')).resolves.toEqual({
      notModified: true,
    });
    expect(header(calls[0]!, 'If-None-Match')).toBe('"v1"');
  });

  it('retourne le corps et l’ETag sur 200', async () => {
    const { fn, calls } = fakeFetch(json(200, { a: 1 }, { ETag: '"v2"' }));
    const client = new ApiClient({ fetch: fn });
    await expect(client.callConditional('offlineSnapshot', null)).resolves.toEqual({
      notModified: false,
      data: { a: 1 },
      etag: '"v2"',
    });
    expect(header(calls[0]!, 'If-None-Match')).toBeUndefined();
  });
});

describe('ApiClient — requêtes', () => {
  it('envoie un GET sans corps ni jeton CSRF, en même origine', async () => {
    const { fn, calls } = fakeFetch(json(200, { needsSetup: false }));
    const client = new ApiClient({ fetch: fn });
    await expect(client.call('setupStatus')).resolves.toEqual({ needsSetup: false });
    expect(calls[0]!.url).toBe('/api/v1/setup/status');
    expect(calls[0]!.init.method).toBe('GET');
    expect(calls[0]!.init.credentials).toBe('same-origin');
    expect(calls[0]!.init.body).toBeUndefined();
    expect(header(calls[0]!, 'X-CSRF-Token')).toBeUndefined();
  });

  it('mémorise le jeton CSRF de la connexion et l’envoie sur les écritures uniquement', async () => {
    const { fn, calls } = fakeFetch(
      json(200, { user, csrfToken: 'jeton-1', mustChangePassword: false }),
      json(200, { items: [], total: 0, page: 1, pageSize: 50 }),
      json(204, undefined),
    );
    const client = new ApiClient({ fetch: fn });
    await client.call('login', { body: { username: 'dr.martin', password: 'secret' } });
    expect(header(calls[0]!, 'Content-Type')).toBe('application/json');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      username: 'dr.martin',
      password: 'secret',
    });
    await client.call('listMovements', { query: { page: 2, productId: 7 } });
    expect(header(calls[1]!, 'X-CSRF-Token')).toBeUndefined();
    expect(calls[1]!.url).toBe('/api/v1/movements?page=2&productId=7');
    await expect(client.call('logout')).resolves.toBeUndefined();
    expect(header(calls[2]!, 'X-CSRF-Token')).toBe('jeton-1');
  });

  it('remplace les paramètres de chemin en les encodant', async () => {
    const { fn, calls } = fakeFetch(json(200, {}));
    const client = new ApiClient({ fetch: fn });
    await client.call('getProduct', { params: { id: 12 } });
    expect(calls[0]!.url).toBe('/api/v1/products/12');
    expect(buildPath('/api/v1/backups/:name', { name: '../x y' })).toBe(
      '/api/v1/backups/..%2Fx%20y',
    );
    expect(() => buildPath('/api/v1/products/:id', {})).toThrow(/manquant/);
  });

  it('envoie le CSV d’import tel quel avec son type', async () => {
    const { fn, calls } = fakeFetch(json(200, {}));
    const client = new ApiClient({ fetch: fn });
    client.setCsrfToken('t');
    await client.call('importProducts', {
      query: { mode: 'dry-run' },
      body: 'nom;gtin\nGants;123',
    });
    expect(header(calls[0]!, 'Content-Type')).toBe('text/csv; charset=utf-8');
    expect(calls[0]!.init.body).toBe('nom;gtin\nGants;123');
  });

  it('sérialise la query en ignorant les valeurs vides', () => {
    expect(buildQuery({ q: 'gants', a: undefined, b: null, c: '', d: true, e: [1, 2] })).toBe(
      '?q=gants&d=true&e=1&e=2',
    );
    expect(buildQuery({})).toBe('');
  });

  it('télécharge un fichier avec un nom assaini', async () => {
    const { fn } = fakeFetch(
      new Response('a;b', {
        status: 200,
        headers: { 'Content-Disposition': 'attachment; filename="../../stock 2026.csv"' },
      }),
    );
    const client = new ApiClient({ fetch: fn });
    const res = await client.download('exportReport', {
      params: { report: 'stock' },
      query: { format: 'csv' },
    });
    expect(res.filename).toBe('.._.._stock 2026.csv');
    expect(await res.blob.text()).toBe('a;b');
    expect(filenameFromDisposition("attachment; filename*=UTF-8''p%C3%A9rim%C3%A9s.pdf", 'x')).toBe(
      'périmés.pdf',
    );
    expect(filenameFromDisposition(null, 'fichier')).toBe('fichier');
  });
});

describe('ApiClient — erreurs et session', () => {
  it('traduit les erreurs en français avec les erreurs par champ', async () => {
    const { fn } = fakeFetch(
      json(409, {
        error: { code: 'STOCK_INSUFFICIENT', message: 'x', details: { available: 3 } },
      }),
    );
    const client = new ApiClient({ fetch: fn });
    client.setCsrfToken('t');
    const err = await client.call('createExit', { body: {} as never }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).toBe('Stock insuffisant : 3 disponibles');
    expect((err as ApiError).status).toBe(409);
  });

  it('signale un 401 sur route protégée et oublie le jeton CSRF', async () => {
    const { fn, calls } = fakeFetch(
      json(401, { error: { code: 'SESSION_EXPIRED', message: '' } }),
      json(204, undefined),
    );
    const client = new ApiClient({ fetch: fn });
    client.setCsrfToken('t');
    const onUnauthorized = vi.fn();
    client.onUnauthorized(onUnauthorized);
    await expect(client.call('listAlerts')).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(onUnauthorized).toHaveBeenCalledOnce();
    expect(client.hasCsrfToken()).toBe(false);
    await client.call('logout');
    expect(header(calls[1]!, 'X-CSRF-Token')).toBeUndefined();
  });

  it('ne redirige pas sur un échec de connexion (route publique)', async () => {
    const { fn } = fakeFetch(json(401, { error: { code: 'INVALID_CREDENTIALS', message: '' } }));
    const client = new ApiClient({ fetch: fn });
    const onUnauthorized = vi.fn();
    client.onUnauthorized(onUnauthorized);
    await expect(
      client.call('login', { body: { username: 'a', password: 'b' } }),
    ).rejects.toMatchObject({
      message: 'Identifiant ou mot de passe incorrect, ou compte temporairement verrouillé.',
    });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('prévient quand le changement de mot de passe est exigé', async () => {
    const { fn } = fakeFetch(
      json(403, { error: { code: 'PASSWORD_CHANGE_REQUIRED', message: '' } }),
    );
    const client = new ApiClient({ fetch: fn });
    const onRequired = vi.fn();
    client.onPasswordChangeRequired(onRequired);
    await expect(client.call('listAlerts')).rejects.toBeInstanceOf(ApiError);
    expect(onRequired).toHaveBeenCalledOnce();
  });

  it('renouvelle une fois le jeton CSRF refusé puis rejoue la requête', async () => {
    const { fn, calls } = fakeFetch(
      json(403, { error: { code: 'CSRF_INVALID', message: '' } }),
      json(200, { user, csrfToken: 'neuf', publicSettings: {}, idleTimeoutSec: 1800 }),
      json(204, undefined),
    );
    const client = new ApiClient({ fetch: fn });
    client.setCsrfToken('ancien');
    await client.call('logout');
    expect(calls.map((c) => c.url)).toEqual([
      '/api/v1/auth/logout',
      '/api/v1/auth/me',
      '/api/v1/auth/logout',
    ]);
    expect(header(calls[2]!, 'X-CSRF-Token')).toBe('neuf');
  });

  it('ne boucle pas si le jeton reste refusé', async () => {
    const csrf = (): Response => json(403, { error: { code: 'CSRF_INVALID', message: '' } });
    const { fn, calls } = fakeFetch(
      csrf(),
      json(200, { user, csrfToken: 'neuf', publicSettings: {}, idleTimeoutSec: 1800 }),
      csrf(),
    );
    const client = new ApiClient({ fetch: fn });
    client.setCsrfToken('ancien');
    await expect(client.call('logout')).rejects.toMatchObject({ code: 'CSRF_INVALID' });
    expect(calls).toHaveLength(3);
  });

  it('transforme une panne réseau en message actionnable', async () => {
    const { fn } = fakeFetch(new TypeError('Failed to fetch'));
    const client = new ApiClient({ fetch: fn });
    await expect(client.call('health')).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      message: expect.stringContaining('poste serveur') as string,
    });
  });

  it('abandonne après le délai maximal', async () => {
    const fn = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException('abort', 'AbortError')),
        );
      })) as unknown as typeof fetch;
    const client = new ApiClient({ fetch: fn });
    await expect(client.call('health', { timeoutMs: 10 })).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
  });

  it('notifie l’activité sur les réponses réussies des routes authentifiées seulement', async () => {
    const { fn } = fakeFetch(json(200, { status: 'ok' }), json(200, { items: [] }));
    const client = new ApiClient({ fetch: fn });
    const onActivity = vi.fn();
    client.onActivity(onActivity);
    await client.call('health');
    expect(onActivity).not.toHaveBeenCalled();
    await client.call('listAlerts');
    expect(onActivity).toHaveBeenCalledOnce();
  });

  it('refuse une réponse illisible', async () => {
    const { fn } = fakeFetch(new Response('<html>', { status: 200 }));
    const client = new ApiClient({ fetch: fn });
    await expect(client.call('health')).rejects.toMatchObject({ code: 'UNEXPECTED_RESPONSE' });
  });
});

describe('messages d’erreur', () => {
  it('ignore les codes inconnus ou hérités de Object.prototype', () => {
    expect(messageForCode('constructor')).toBeNull();
    expect(messageForCode('toString')).toBeNull();
    expect(messageForCode('NOT_A_CODE')).toBeNull();
    expect(messageForCode('NOT_FOUND')).toBe('Élément introuvable.');
  });

  it('se rabat sur le message serveur pour un code inconnu, sinon un message générique', () => {
    expect(parseErrorBody(418, { error: { code: 'TEAPOT', message: 'Théière' } }).message).toBe(
      'Théière',
    );
    expect(parseErrorBody(500, 'oups').code).toBe('INTERNAL_ERROR');
    expect(
      parseErrorBody(400, {
        error: { code: 'VALIDATION_ERROR', message: '', fields: { a: 'x', b: 3 } },
      }).fields,
    ).toEqual({ a: 'x' });
  });
});
