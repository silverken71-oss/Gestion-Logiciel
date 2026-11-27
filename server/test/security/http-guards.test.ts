import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeClock } from '../helpers/clock.js';
import { RateLimiter } from '../../src/http/rate-limit.js';
import { isLoopback, isPrivateAddress, normalizeIp } from '../../src/http/ip-guard.js';
import { createHostMatcher, defaultAllowedHosts, hostnameOf } from '../../src/http/host-guard.js';
import { CONTENT_SECURITY_POLICY } from '../../src/http/security-headers.js';
import { createAuthTestApp, ORIGIN, PASSWORD, type AuthTestApp } from '../auth/helpers.js';

describe('garde d’IP (unitaire)', () => {
  it.each([
    ['127.0.0.1', true],
    ['10.1.2.3', true],
    ['172.16.0.1', true],
    ['172.31.255.255', true],
    ['172.32.0.1', false],
    ['192.168.1.10', true],
    ['169.254.3.4', true],
    ['8.8.8.8', false],
    ['::1', true],
    ['fd12:3456::1', true],
    ['fe80::1%eth0', true],
    ['2001:db8::1', false],
    ['::ffff:192.168.0.5', true],
    ['::ffff:8.8.8.8', false],
    ['nimportequoi', false],
  ])('%s → %s', (ip, ok) => {
    expect(isPrivateAddress(ip)).toBe(ok);
  });

  it('boucle locale', () => {
    expect(isLoopback('127.0.0.5')).toBe(true);
    expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopback('::1')).toBe(true);
    expect(isLoopback('192.168.1.1')).toBe(false);
    expect(normalizeIp('FE80::1%en0')).toBe('fe80::1');
  });
});

describe('garde d’hôte (unitaire)', () => {
  it('extrait le nom d’hôte', () => {
    expect(hostnameOf('LOCALHOST:8443')).toBe('localhost');
    expect(hostnameOf('[::1]:8443')).toBe('::1');
    expect(hostnameOf('pc-cabinet.local.')).toBe('pc-cabinet.local');
    expect(hostnameOf('evil.com/x')).toBeNull();
    expect(hostnameOf(undefined)).toBeNull();
  });

  it('compare aux noms autorisés', () => {
    const ok = createHostMatcher(['localhost', 'pc.local', '192.168.1.2']);
    expect(ok('pc.local:8443')).toBe(true);
    expect(ok('192.168.1.2')).toBe(true);
    expect(ok('attaquant.example')).toBe(false);
    expect(defaultAllowedHosts()).toContain('localhost');
  });
});

describe('limiteur maison (unitaire)', () => {
  it('fenêtres combinées, remise à zéro, mémoire bornée', () => {
    const clock = createFakeClock();
    const l = new RateLimiter(
      [
        { limit: 2, windowMs: 1000 },
        { limit: 3, windowMs: 10_000 },
      ],
      clock,
      5,
    );
    expect(l.hit('a').allowed).toBe(true);
    expect(l.hit('a').allowed).toBe(true);
    expect(l.hit('a')).toEqual({ allowed: false, retryAfterSec: 1 });
    clock.advance(1000);
    const d = l.hit('a'); // 4e dans la fenêtre longue
    expect(d.allowed).toBe(false);
    expect(d.retryAfterSec).toBe(9);
    l.reset('a');
    expect(l.hit('a').allowed).toBe(true);
    for (let i = 0; i < 20; i++) l.hit(`k${i}`);
    expect(l.size).toBeLessThanOrEqual(5);
  });
});

let t: AuthTestApp;
beforeEach(async () => {
  t = await createAuthTestApp();
});
afterEach(async () => {
  await t.close();
});

describe('en-têtes de sécurité', () => {
  it.each([
    ['GET', '/api/v1/health', 200],
    ['GET', '/api/v1/inexistant', 404],
    ['GET', '/api/v1/auth/me', 401],
  ])('%s %s (%i) porte CSP et en-têtes', async (method, url, status) => {
    const res = await t.app.inject({ method: method as 'GET', url });
    expect(res.statusCode).toBe(status);
    expect(res.headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['content-security-policy']).toContain("require-trusted-types-for 'script'");
    expect(res.headers['content-security-policy']).toContain('trusted-types gs-sw;');
    expect(res.headers['content-security-policy']).not.toContain("trusted-types 'none'");
    // RT2-04 : includeSubDomains volontairement omis (cf. security-headers.ts).
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['permissions-policy']).toContain('camera=(self)');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers.server).toBeUndefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('les refus des gardes portent aussi les en-têtes', async () => {
    const res = await t.app.inject({
      method: 'GET',
      url: '/api/v1/health',
      remoteAddress: '8.8.8.8',
    });
    expect(res.statusCode).toBe(403);
    expect(res.headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
  });
});

describe('gardes réseau (intégration)', () => {
  it('IP publique → 403 IP_FORBIDDEN ; LAN et IPv4 mappée acceptées', async () => {
    const pub = await t.app.inject({
      method: 'GET',
      url: '/api/v1/health',
      remoteAddress: '8.8.8.8',
    });
    expect(pub.json().error.code).toBe('IP_FORBIDDEN');
    for (const ip of ['192.168.1.30', '::ffff:10.0.0.4', 'fe80::12'])
      expect(
        (await t.app.inject({ method: 'GET', url: '/api/v1/health', remoteAddress: ip }))
          .statusCode,
      ).toBe(200);
  });

  it('allowPublic lève la garde d’IP', async () => {
    const open = await createAuthTestApp({ auth: { allowPublic: true } });
    try {
      const res = await open.app.inject({
        method: 'GET',
        url: '/api/v1/health',
        remoteAddress: '8.8.8.8',
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await open.close();
    }
  });

  it('Host étranger (DNS rebinding) → 421', async () => {
    const res = await t.app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { host: 'attaquant.example' },
    });
    expect(res.statusCode).toBe(421);
    expect(res.json().error.code).toBe('MISDIRECTED_REQUEST');
    const ok = await t.app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { host: 'gestion.local:8443' },
    });
    expect(ok.statusCode).toBe(200);
  });

  it('limite globale par IP (300/min par défaut, ici réduite)', async () => {
    const limited = await createAuthTestApp({
      auth: { rateLimits: { global: [{ limit: 3, windowMs: 60_000 }] } },
    });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 4; i++)
        codes.push((await limited.app.inject({ method: 'GET', url: '/api/v1/health' })).statusCode);
      expect(codes).toEqual([200, 200, 200, 429]);
    } finally {
      await limited.close();
    }
  });
});

describe('limites de corps', () => {
  it('JSON > 64 Kio → 413', async () => {
    const res = await t.request({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'a', password: 'x'.repeat(70 * 1024) },
    });
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('Content-Length annoncé trop grand → 413 avant lecture', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: {
        'content-type': 'application/json',
        'content-length': String(10 * 1024 * 1024),
        origin: ORIGIN,
      },
      payload: '{}',
    });
    expect(res.statusCode).toBe(413);
  });

  it('pollution de prototype refusée', async () => {
    const res = await t.request({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: '{"username":"a","password":"b","__proto__":{"admin":true}}',
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('CSRF et Origin', () => {
  beforeEach(async () => {
    await t.createUser({ username: 'marie' });
  });

  const logout = (headers: Record<string, string>, cookie: string) =>
    t.app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie, ...headers } });

  it('accepte jeton + Origin corrects', async () => {
    const s = await t.login('marie');
    expect((await logout({ origin: ORIGIN, 'x-csrf-token': s.csrf }, s.cookie)).statusCode).toBe(
      204,
    );
  });

  it('Referer de même origine accepté à défaut d’Origin', async () => {
    const s = await t.login('marie');
    const res = await logout({ referer: `${ORIGIN}/compte`, 'x-csrf-token': s.csrf }, s.cookie);
    expect(res.statusCode).toBe(204);
  });

  it.each([
    ['sans jeton', { origin: ORIGIN }, 'CSRF_INVALID'],
    ['mauvais jeton', { origin: ORIGIN, 'x-csrf-token': 'x'.repeat(43) }, 'CSRF_INVALID'],
    ['mauvaise Origin', { origin: 'http://evil.example', 'x-csrf-token': '' }, 'ORIGIN_INVALID'],
    ['Origin null', { origin: 'null' }, 'ORIGIN_INVALID'],
    ['ni Origin ni Referer', {}, 'ORIGIN_INVALID'],
    ['autre port', { origin: 'http://localhost:8080' }, 'ORIGIN_INVALID'],
    ['https au lieu de http', { origin: 'https://localhost' }, 'ORIGIN_INVALID'],
  ])('%s → 403', async (_label, headers, code) => {
    const s = await t.login('marie');
    const h: Record<string, string> = { ...headers };
    if (h['x-csrf-token'] === '') h['x-csrf-token'] = s.csrf;
    const res = await logout(h, s.cookie);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe(code);
    // La session n'a pas été détruite.
    expect(
      (await t.request({ method: 'GET', url: '/api/v1/auth/me', session: s })).statusCode,
    ).toBe(200);
  });

  it('le jeton CSRF d’une autre session est refusé', async () => {
    const a = await t.login('marie');
    t.clock.advance(7000);
    const b = await t.login('marie');
    expect((await logout({ origin: ORIGIN, 'x-csrf-token': b.csrf }, a.cookie)).statusCode).toBe(
      403,
    );
  });

  it('login cross-origin refusé (contrôle Origin seul sur les routes publiques)', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: 'http://evil.example' },
      payload: { username: 'marie', password: PASSWORD },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('ORIGIN_INVALID');
  });

  it('text/plain (formulaire cross-site) → 415', async () => {
    const s = await t.login('marie');
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/auth/password',
      headers: {
        cookie: s.cookie,
        origin: ORIGIN,
        'x-csrf-token': s.csrf,
        'content-type': 'text/plain',
      },
      payload: 'currentPassword=x',
    });
    expect(res.statusCode).toBe(415);
  });
});
