import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../../src/config.js';
import { withExtraNames } from '../../src/tls/lan-addresses.js';
import { createStaticSite } from '../../src/http/static.js';
import { createTestApp, type TestApp } from '../helpers/test-app.js';

const open: TestApp[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

const files = new Map<string, Buffer>([
  ['index.html', Buffer.from('<!doctype html><title>app</title>')],
  ['assets/app-1a2b.js', Buffer.from('console.log(1)')],
  ['sw.js', Buffer.from('//sw')],
]);

async function app(): Promise<TestApp> {
  const t = await createTestApp({ staticSite: createStaticSite(files) });
  open.push(t);
  return t;
}

describe('service de la SPA', () => {
  it('sert l’index, les assets fingerprintés (immuables) et le service worker', async () => {
    const t = await app();
    const index = await t.app.inject({ method: 'GET', url: '/' });
    expect(index.statusCode).toBe(200);
    expect(index.headers['content-type']).toContain('text/html');
    expect(index.headers['cache-control']).toBe('no-cache');
    expect(index.headers['content-security-policy']).toContain("default-src 'none'");
    const js = await t.app.inject({ method: 'GET', url: '/assets/app-1a2b.js' });
    expect(js.headers['cache-control']).toContain('immutable');
    expect(js.headers['content-type']).toContain('javascript');
    expect((await t.app.inject({ method: 'GET', url: '/sw.js' })).headers['cache-control']).toBe(
      'no-cache',
    );
  });

  it('rend l’index pour une route du routeur client, 304 si inchangé', async () => {
    const t = await app();
    const res = await t.app.inject({ method: 'GET', url: '/stock/produits/12?x=1' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<title>app</title>');
    const again = await t.app.inject({
      method: 'GET',
      url: '/',
      headers: { 'if-none-match': String(res.headers.etag) },
    });
    expect(again.statusCode).toBe(304);
  });

  it('ne masque pas les 404 de l’API ni les fichiers absents, ni les écritures', async () => {
    const t = await app();
    const api = await t.app.inject({ method: 'GET', url: '/api/v1/inconnu' });
    expect(api.statusCode).toBe(404);
    expect(api.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
    expect((await t.app.inject({ method: 'GET', url: '/absent.png' })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'POST', url: '/' })).statusCode).toBe(404);
  });
});

describe('configuration des ports', () => {
  it('HTTPS 8443 par défaut, configurable, éphémère avec --port 0', () => {
    expect(parseConfig([], {}, 'linux')).toMatchObject({ port: 8080, httpsPort: 8443 });
    expect(parseConfig(['--https-port', '9443'], {}, 'linux').httpsPort).toBe(9443);
    expect(parseConfig([], { GS_HTTPS_PORT: '9000' }, 'linux').httpsPort).toBe(9000);
    expect(parseConfig(['--port', '0'], {}, 'linux').httpsPort).toBe(0);
  });

  it('exige --tls-cert et --tls-key ensemble', () => {
    expect(() => parseConfig(['--tls-cert', 'a.pem'], {}, 'linux')).toThrow(/ensemble/);
    expect(parseConfig(['--tls-cert', 'a', '--tls-key', 'b'], {}, 'linux')).toMatchObject({
      tlsCert: 'a',
      tlsKey: 'b',
    });
  });

  it('noms supplémentaires (Docker) : variable ou option, seules IP privées et noms valides', () => {
    expect(
      parseConfig(['--extra-name', 'a.local'], { GS_EXTRA_NAMES: '192.168.1.5, b' }, 'linux')
        .extraNames,
    ).toEqual(['192.168.1.5', 'b', 'a.local']);
    const merged = withExtraNames({ dns: ['localhost'], ips: ['127.0.0.1'] }, [
      '192.168.1.5',
      '8.8.8.8',
      'Cabinet.LOCAL',
      'pas valide!',
      'fd00::1',
    ]);
    expect(merged.ips).toEqual(['127.0.0.1', '192.168.1.5', 'fd00::1']);
    expect(merged.dns).toEqual(['cabinet.local', 'localhost']);
  });
});
