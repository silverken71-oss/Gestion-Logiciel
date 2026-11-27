/**
 * RT-02 : démarrage réel (`startServer`) avec HTTPS + HTTP. L'application ne répond en clair que
 * sur la boucle locale ; ailleurs HTTP ne sert que la page de la CA et la redirection vers HTTPS.
 * Les requêtes « depuis le LAN » sont simulées par l'en-tête `Host` (la socket reste en loopback).
 */
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TLSSocket } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseConfig } from '../../src/config.js';
import { startServer, type RunningServer } from '../../src/main.js';
import type { CertNames } from '../../src/tls/lan-addresses.js';

let dataDir: string;
let server: RunningServer;
let names: CertNames = {
  dns: ['cabinet-pc', 'cabinet-pc.local', 'localhost'],
  ips: ['127.0.0.1', '192.168.1.20', '::1'],
};
let httpPort: number;
let httpsPort: number;

interface Res {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function plain(path: string, host: string, method = 'GET'): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: httpPort, path, method, headers: { host } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}

function secure(path: string, ca: string | undefined): Promise<Res & { cert: X509Certificate }> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      {
        host: '127.0.0.1',
        port: httpsPort,
        path,
        servername: 'localhost',
        agent: false,
        headers: { host: 'localhost' },
        ...(ca ? { ca } : {}),
      },
      (res) => {
        const peer = (res.socket as TLSSocket).getPeerCertificate();
        const cert = new X509Certificate(peer.raw);
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
            cert,
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'gs-https-'));
  server = await startServer({
    config: parseConfig(['--data-dir', dataDir, '--port', '0'], {}, 'linux'),
    log: () => undefined,
    logger: false,
    auth: { password: { params: { ln: 10, r: 8, p: 1 } } },
    publicAddresses: () => [],
    tlsNames: () => names,
  });
  httpPort = Number(new URL(server.url).port);
  httpsPort = Number(new URL(server.httpsUrl).port);
});

afterAll(async () => {
  await server?.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('HTTPS', () => {
  it('sert l’API avec un certificat signé par la CA locale, HSTS compris', async () => {
    const ca = (await plain('/ca.crt', 'cabinet-pc.local')).body;
    const res = await secure('/api/v1/health', ca);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ status: 'ok' });
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(res.cert.subjectAltName).toContain('IP Address:192.168.1.20');
  });

  it('est refusé par un navigateur qui ne connaît pas la CA', async () => {
    await expect(secure('/api/v1/health', undefined)).rejects.toThrow(/certificate|self.signed/i);
  });
});

describe('HTTP (8080)', () => {
  it('sert l’application en clair sur localhost seulement', async () => {
    const res = await plain('/api/v1/health', `localhost:${httpPort}`);
    expect(res.status).toBe(200);
  });

  it('redirige vers HTTPS (308) pour un nom du cabinet', async () => {
    const res = await plain('/stock?a=1', `cabinet-pc.local:${httpPort}`);
    expect(res.status).toBe(308);
    expect(res.headers.location).toBe(`https://cabinet-pc.local:${httpsPort}/stock?a=1`);
    const byIp = await plain('/', `192.168.1.20:${httpPort}`);
    expect(byIp.headers.location).toBe(`https://192.168.1.20:${httpsPort}/`);
  });

  it('n’expose pas l’API en clair hors localhost', async () => {
    const res = await plain('/api/v1/health', `192.168.1.20:${httpPort}`);
    expect(res.status).toBe(308);
    expect(res.body).not.toContain('"ok"');
    expect((await plain('/api/v1/auth/login', 'cabinet-pc.local', 'POST')).status).toBe(405);
  });

  it('sert la CA et sa page d’aide avec l’empreinte', async () => {
    const crt = await plain('/ca.crt', 'cabinet-pc.local');
    expect(crt.status).toBe(200);
    expect(crt.headers['content-type']).toBe('application/x-x509-ca-cert');
    expect(crt.headers['content-disposition']).toContain('attachment');
    expect(crt.body).toContain('BEGIN CERTIFICATE');
    expect(new X509Certificate(crt.body).ca).toBe(true);
    const page = await plain('/certificat.html', 'cabinet-pc.local');
    expect(page.status).toBe(200);
    expect(page.body).toContain(server.tls.caFingerprint()!);
    for (const os of ['Windows', 'Mac', 'iPhone', 'Android']) expect(page.body).toContain(os);
    expect(page.body).not.toMatch(/<script|style=/);
    expect((await plain('/certificat.css', 'cabinet-pc.local')).status).toBe(200);
  });

  it('refuse un nom d’hôte inconnu (pas de redirection ouverte)', async () => {
    expect((await plain('/', 'evil.example.com')).status).toBe(421);
    expect((await plain('/', 'cabinet-pc.local@evil.com')).status).toBe(421);
  });
});

describe('renouvellement à chaud', () => {
  it('suit le changement d’adresse IP sans toucher à la CA', async () => {
    const before = server.tls.caFingerprint();
    names = { ...names, ips: ['127.0.0.1', '10.1.2.3', '::1'] };
    // Garde d'hôte : la nouvelle adresse est servie tout de suite.
    expect((await plain('/', `10.1.2.3:${httpPort}`)).status).toBe(308);
    await server.scheduler.tick(); // tick de démarrage éventuellement en cours
    await server.scheduler.tick();
    const ca = (await plain('/ca.crt', 'cabinet-pc.local')).body;
    const res = await secure('/api/v1/health', ca);
    expect(res.cert.subjectAltName).toContain('IP Address:10.1.2.3');
    expect(res.cert.subjectAltName).not.toContain('192.168.1.20');
    expect(server.tls.caFingerprint()).toBe(before);
    const audited = server.app.deps.read.all<{ action: string }>(
      "SELECT action FROM audit_log WHERE action = 'CERT_RENEWED'",
    );
    expect(audited).toHaveLength(1);
  });
});
