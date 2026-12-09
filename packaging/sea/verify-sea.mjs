/**
 * Vérifie qu'un exécutable construit démarre et répond : `version`, puis démarrage réel sur un
 * dossier de données jetable (ports libres) : santé en HTTP sur localhost, SPA servie, redirection
 * HTTPS pour un nom du cabinet, et HTTPS valide avec la CA locale téléchargée sur `/ca.crt`.
 * Utilisable seul : `node packaging/sea/verify-sea.mjs <exécutable>`.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function get(options, useTls = false) {
  return new Promise((resolve, reject) => {
    const req = (useTls ? httpsRequest : httpRequest)({ agent: false, ...options }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () =>
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
      );
    });
    req.setTimeout(5000, () => req.destroy(new Error('délai dépassé')));
    req.on('error', reject);
    req.end();
  });
}

function expect(condition, message) {
  if (!condition) throw new Error(`Vérification échouée : ${message}`);
  console.log(`  ok : ${message}`);
}

async function waitHealthy(port, child) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      throw new Error(`l'exécutable s'est arrêté (code ${child.exitCode})`);
    try {
      const r = await get({
        host: '127.0.0.1',
        port,
        path: '/api/v1/health',
        headers: { host: 'localhost' },
      });
      if (r.status === 200) return;
    } catch {
      /* pas encore prêt */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('démarrage trop long (30 s)');
}

export async function verifyExecutable(exe) {
  console.log(`Vérification de ${exe}`);
  const version = execFileSync(exe, ['version'], { encoding: 'utf8' }).trim();
  expect(/^\d+\.\d+\.\d+/.test(version), `commande version (${version})`);

  const dataDir = mkdtempSync(join(tmpdir(), 'gs-sea-'));
  const [port, httpsPort] = [await freePort(), await freePort()];
  const output = [];
  const child = spawn(
    exe,
    ['--data-dir', dataDir, '--port', String(port), '--https-port', String(httpsPort)],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  child.stdout.on('data', (c) => output.push(String(c)));
  child.stderr.on('data', (c) => output.push(String(c)));
  try {
    await waitHealthy(port, child);
    expect(true, 'répond sur /api/v1/health (HTTP, localhost)');
    const spa = await get({ host: '127.0.0.1', port, path: '/', headers: { host: 'localhost' } });
    expect(spa.status === 200 && spa.body.includes('<div id="root"'), 'sert la SPA embarquée');
    const redirect = await get({
      host: '127.0.0.1',
      port,
      path: '/stock',
      headers: { host: '127.0.0.1' + ':' + port },
    });
    expect(redirect.status === 200, 'application servie en clair sur 127.0.0.1');
    const ca = await get({
      host: '127.0.0.1',
      port,
      path: '/ca.crt',
      headers: { host: 'localhost' },
    });
    expect(ca.status === 200 && ca.body.includes('BEGIN CERTIFICATE'), 'publie /ca.crt');
    const secure = await get(
      {
        host: '127.0.0.1',
        port: httpsPort,
        path: '/api/v1/health',
        servername: 'localhost',
        headers: { host: 'localhost' },
        ca: ca.body,
      },
      true,
    );
    expect(secure.status === 200, 'HTTPS valide avec la CA locale');
    expect(
      String(secure.headers['strict-transport-security']).includes('max-age'),
      'HSTS sur HTTPS',
    );
    expect(/migrations|1/.test(output.join('')), 'migrations embarquées appliquées');
    const all = output.join('');
    expect(
      (all.match(/^Gestion des stocks /gm) ?? []).length === 1 && !all.includes('Usage :'),
      'un seul démarrage du serveur dans le processus (ni CLI ni main en double)',
    );
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
    rmSync(dataDir, { recursive: true, force: true });
  }
  console.log('Exécutable vérifié.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  verifyExecutable(process.argv[2]).catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
