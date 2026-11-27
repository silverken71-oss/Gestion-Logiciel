/** Service de la SPA : table en mémoire, repli index.html, cache, compression, 404 JSON pour l'API. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseConfig } from '../../src/config.js';
import { withExtraNames } from '../../src/tls/lan-addresses.js';
import {
  createStaticSite,
  loadStaticDir,
  makeStaticFile,
  registerStatic,
} from '../../src/http/static.js';
import { createTestApp, type TestApp } from '../helpers/test-app.js';

let dir: string;
const BIG_JS = `console.log("${'x'.repeat(2000)}");`;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'gs-static-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>SPA</title>');
  writeFileSync(join(dir, 'assets', 'app-abc123.js'), BIG_JS);
  writeFileSync(join(dir, 'favicon.svg'), '<svg/>');
  writeFileSync(join(dir, 'sw.js'), 'self.addEventListener("fetch",()=>{});');
  writeFileSync(join(dir, 'manifest.webmanifest'), '{}');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const open: TestApp[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

/** Application de test servant le build disque `dir` (option `staticDir`). */
async function app(): Promise<TestApp['app']> {
  const t = await createTestApp({ staticDir: dir });
  open.push(t);
  return t.app;
}

describe('loadStaticDir / createStaticSite', () => {
  it('refuse un dossier absent ou sans index.html', async () => {
    expect(loadStaticDir(join(dir, 'nope'))).toBeNull();
    expect(loadStaticDir(join(dir, 'assets'))).toBeNull();
    const t = await createTestApp();
    open.push(t);
    expect(registerStatic(t.app, join(dir, 'nope'))).toBe(false);
  });
  it('sert le fichier exact, replie les routes SPA, refuse API et fichiers inconnus', () => {
    const site = createStaticSite(loadStaticDir(dir)!);
    expect(site('/favicon.svg')?.type).toContain('image/svg');
    expect(site('/produits/12')?.type).toContain('text/html');
    expect(site('/api/v1/inconnu')).toBeNull();
    expect(site('/absent.js')).toBeNull();
    expect(site('/%E0%A4%A')).toBeNull();
    expect(site('/a\\b')).toBeNull();
  });
  it('ne compresse que les contenus textuels assez gros', () => {
    expect(makeStaticFile(Buffer.from('x'), 'text/plain').gzip).toBeNull();
    expect(makeStaticFile(Buffer.alloc(4096), 'image/png').br).toBeNull();
    expect(makeStaticFile(Buffer.from(BIG_JS), 'text/javascript').br).not.toBeNull();
  });
});

describe('route statique', () => {
  it('sert index.html avec revalidation et ETag, 304 si inchangé', async () => {
    const a = await app();
    const res = await a.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-cache');
    const etag = String(res.headers.etag);
    const again = await a.inject({ method: 'GET', url: '/', headers: { 'if-none-match': etag } });
    expect(again.statusCode).toBe(304);
    const spa = await a.inject({ method: 'GET', url: '/admin/audit?x=1' });
    expect(spa.body).toContain('<title>SPA</title>');
  });
  it('fichiers à empreinte : immuables et compressés selon Accept-Encoding', async () => {
    const a = await app();
    const gz = await a.inject({
      method: 'GET',
      url: '/assets/app-abc123.js',
      headers: { 'accept-encoding': 'gzip' },
    });
    expect(gz.headers['cache-control']).toContain('immutable');
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(gunzipSync(gz.rawPayload).toString()).toBe(BIG_JS);
    const plain = await a.inject({ method: 'GET', url: '/assets/app-abc123.js' });
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.body).toBe(BIG_JS);
  });
  it('sw.js et le manifeste sont toujours revalidés (no-cache)', async () => {
    const a = await app();
    for (const url of ['/sw.js', '/manifest.webmanifest']) {
      const res = await a.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('no-cache');
    }
  });
  it('404 JSON pour une API ou un fichier inconnu ; HEAD sans corps', async () => {
    const a = await app();
    const api = await a.inject({ method: 'GET', url: '/api/v1/rien' });
    expect(api.statusCode).toBe(404);
    expect(api.json().error.code).toBe('NOT_FOUND');
    expect((await a.inject({ method: 'GET', url: '/x.js' })).statusCode).toBe(404);
    const head = await a.inject({ method: 'HEAD', url: '/' });
    expect(head.statusCode).toBe(200);
    expect(head.body).toBe('');
  });
});

const files = new Map<string, Buffer>([
  ['index.html', Buffer.from('<!doctype html><title>app</title>')],
  ['assets/app-1a2b.js', Buffer.from('console.log(1)')],
  ['sw.js', Buffer.from('//sw')],
]);

async function siteApp(): Promise<TestApp> {
  const t = await createTestApp({ staticSite: createStaticSite(files) });
  open.push(t);
  return t;
}

describe('service de la SPA', () => {
  it('sert l’index, les assets fingerprintés (immuables) et le service worker', async () => {
    const t = await siteApp();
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
    const t = await siteApp();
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
    const t = await siteApp();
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
