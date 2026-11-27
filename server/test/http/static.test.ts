/** Service de la SPA : table en mémoire, repli index.html, cache, compression, 404 JSON pour l'API. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildStaticTable, registerStatic, resolveStatic } from '../../src/http/static.js';
import { installRouteGuard } from '../../src/http/register-route.js';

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

async function app() {
  const a = Fastify({ logger: false });
  installRouteGuard(a);
  expect(registerStatic(a, dir)).toBe(true);
  await a.ready();
  return a;
}

describe('buildStaticTable / resolveStatic', () => {
  it('refuse un dossier absent ou sans index.html', () => {
    expect(buildStaticTable(join(dir, 'nope'))).toBeNull();
    expect(buildStaticTable(join(dir, 'assets'))).toBeNull();
  });
  it('sert le fichier exact, replie les routes SPA, refuse API et fichiers inconnus', () => {
    const t = buildStaticTable(dir)!;
    expect(resolveStatic(t, '/favicon.svg')?.type).toContain('image/svg');
    expect(resolveStatic(t, '/produits/12')?.type).toContain('text/html');
    expect(resolveStatic(t, '/api/v1/inconnu')).toBeNull();
    expect(resolveStatic(t, '/absent.js')).toBeNull();
    expect(resolveStatic(t, '/%E0%A4%A')).toBeNull();
    expect(resolveStatic(t, '/a\\b')).toBeNull();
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
    await a.close();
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
    await a.close();
  });
  it('sw.js et le manifeste sont toujours revalidés (no-cache)', async () => {
    const a = await app();
    for (const url of ['/sw.js', '/manifest.webmanifest']) {
      const res = await a.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('no-cache');
    }
    await a.close();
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
    await a.close();
  });
});
