import { ApiClient } from '../api/client.js';

export type Handler = (req: { body: unknown; headers: Record<string, string>; url: string }) => {
  status: number;
  body?: unknown;
};

/**
 * Faux serveur pour les tests d'écrans : `handlers['POST /api/v1/auth/login']`.
 * Toute requête non prévue répond 500 (le test échoue de façon visible).
 */
export function fakeApi(handlers: Record<string, Handler>) {
  const requests: Array<{ key: string; body: unknown; headers: Record<string, string> }> = [];
  const fetchImpl = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const key = `${init?.method ?? 'GET'} ${url.split('?')[0]}`;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    requests.push({ key, body, headers });
    const handler = handlers[key];
    const res = handler
      ? handler({ body, headers, url })
      : { status: 500, body: { error: { code: 'INTERNAL_ERROR', message: key } } };
    return Promise.resolve(
      new Response(res.body === undefined ? null : JSON.stringify(res.body), {
        status: res.status,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  }) as typeof fetch;
  return { client: new ApiClient({ fetch: fetchImpl }), requests };
}

export const ADMIN = {
  id: 1,
  username: 'dr.martin',
  displayName: 'Dr Martin',
  role: 'admin' as const,
};

export function meBody(overrides: { mustChangePassword?: boolean; role?: 'admin' | 'user' } = {}) {
  return {
    user: {
      ...ADMIN,
      role: overrides.role ?? 'admin',
      mustChangePassword: overrides.mustChangePassword ?? false,
      lastLoginAt: '2026-11-26T07:15:00.000Z',
    },
    csrfToken: 'csrf-me',
    publicSettings: {
      cabinetName: 'Cabinet du Parc',
      timezone: 'Europe/Paris',
      expiryTiers: [90, 30, 7],
      defaultKitPeriodDays: 30,
      soundFeedback: true,
      offlineEnabled: true,
    },
    idleTimeoutSec: 1800,
  };
}

export const ok = (body?: unknown) => () => ({ status: body === undefined ? 204 : 200, body });
export const fail = (status: number, code: string) => () => ({
  status,
  body: { error: { code, message: code } },
});
