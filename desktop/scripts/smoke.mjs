/**
 * Test de démarrage de l'application de bureau (CI Linux sous xvfb, ou local) :
 * lance Electron en mode « poste principal » sur un dossier utilisateur jetable et des ports
 * libres ; l'application démarre le serveur, ouvre sa fenêtre, vérifie que la page du serveur est
 * chargée avec les réglages de sécurité attendus, puis quitte (`GS_DESKTOP_SMOKE=1`).
 *
 *   node desktop/scripts/smoke.mjs                       # Electron de node_modules + desktop/dist
 *   node desktop/scripts/smoke.mjs <exécutable empaqueté> # application construite (--dir, AppImage)
 *   node desktop/scripts/smoke.mjs --secondaire [exécutable]
 *       poste secondaire : un serveur (exécutable SEA) est démarré à part, sa CA est épinglée et
 *       la fenêtre doit charger https://localhost:<port> en ne faisant confiance qu'à cette CA.
 *   node desktop/scripts/smoke.mjs --ca-etrangere [exécutable]
 *       contre-épreuve : la CA épinglée est celle d'un autre serveur → le chargement doit échouer.
 *
 * Prérequis : `npm run build -w desktop`, Electron téléchargé (`npm run electron:install -w
 * desktop`) et, sans exécutable empaqueté, le serveur (`npm run build:sea` ou `node` >= 22.22).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { X509Certificate } from 'node:crypto';
import { get } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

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

const foreignCa = process.argv.includes('--ca-etrangere');
const secondary = foreignCa || process.argv.includes('--secondaire');
const SEA_NAME = process.platform === 'win32' ? 'gestion-stock.exe' : 'gestion-stock';
function fetchText(url) {
  return new Promise((resolve, reject) => {
    get(url, { headers: { host: 'localhost' } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () =>
        res.statusCode === 200 ? resolve(body) : reject(new Error(String(res.statusCode))),
      );
    }).on('error', reject);
  });
}

const packaged = process.argv.slice(2).find((a) => !a.startsWith('--'));
const electron = packaged ?? createRequire(import.meta.url)('electron');
const args = packaged ? [] : [ROOT];
// Sandbox du système (Chromium) : indisponible en root ou si les espaces de noms sont bloqués.
if (process.getuid?.() === 0 || process.env.GS_SMOKE_NO_SANDBOX === '1') args.push('--no-sandbox');

const userData = mkdtempSync(join(tmpdir(), 'gs-bureau-'));
const servers = [];

/** Démarre un serveur (exécutable SEA) de test et renvoie ses ports et le PEM de sa CA. */
async function startTestServer(name) {
  const exe = join(ROOT, '..', 'packaging', 'sea', 'dist', SEA_NAME);
  const [port, httpsPort] = [await freePort(), await freePort()];
  const dir = join(userData, name);
  const args = [
    '--data-dir',
    dir,
    '--lan',
    '--port',
    String(port),
    '--https-port',
    String(httpsPort),
  ];
  servers.push(spawn(exe, args, { stdio: 'ignore' }));
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const caPem = await fetchText(`http://127.0.0.1:${port}/ca.crt`).catch(() => null);
    if (caPem) return { httpsPort, caPem };
  }
  throw new Error('serveur du test injoignable');
}

let smokeConfig;
if (secondary) {
  const target = await startTestServer('serveur');
  // --ca-etrangere : on épingle la CA d'un AUTRE serveur ; la fenêtre doit refuser de charger.
  const pinned = foreignCa ? (await startTestServer('autre')).caPem : target.caPem;
  smokeConfig = JSON.stringify({
    version: 1,
    mode: 'secondaire',
    host: 'localhost',
    httpsPort: target.httpsPort,
    caPem: pinned,
    caFingerprint: new X509Certificate(pinned).fingerprint256,
  });
}
const env = {
  ...process.env,
  GS_DESKTOP_SMOKE: '1',
  GS_DESKTOP_USER_DATA: userData,
  GS_DESKTOP_SMOKE_HTTP_PORT: String(await freePort()),
  GS_DESKTOP_SMOKE_HTTPS_PORT: String(await freePort()),
  ELECTRON_ENABLE_LOGGING: '1',
  ...(smokeConfig ? { GS_DESKTOP_SMOKE_CONFIG: smokeConfig } : {}),
};
delete env.ELECTRON_RUN_AS_NODE;

console.log(`Démarrage : ${electron} ${args.join(' ')}`);
const child = spawn(electron, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
child.stdout.on('data', (c) => (output += c));
child.stderr.on('data', (c) => (output += c));
const timer = setTimeout(() => child.kill('SIGKILL'), 150_000);
const code = await new Promise((resolve) => child.on('exit', (c) => resolve(c ?? 1)));
clearTimeout(timer);
for (const srv of servers) srv.kill();
await new Promise((r) => setTimeout(r, 500));
rmSync(userData, { recursive: true, force: true });

const ok =
  /GS_DESKTOP_SMOKE_OK url=(\S+) titre=(".*?") page=\[undefined undefined true object actif\]/.exec(
    output,
  );
if (foreignCa) {
  const refused = !ok && /GS_DESKTOP_SMOKE_FAIL chargement impossible/.test(output);
  if (!refused) {
    console.error(output.split('\n').slice(-60).join('\n'));
    console.error('Échec : un certificat non émis par la CA épinglée a été accepté.');
    process.exit(1);
  }
  console.log('  ok : certificat d’une CA non épinglée refusé (chargement impossible)');
  process.exit(0);
}
if (code !== 0 || !ok) {
  console.error(output.split('\n').slice(-60).join('\n'));
  console.error(`Échec du test de démarrage (code ${code}).`);
  process.exit(1);
}
if (secondary && !ok[1].startsWith('https://localhost:')) {
  console.error(`Adresse inattendue pour un poste secondaire : ${ok[1]}`);
  process.exit(1);
}
console.log(`  ok : fenêtre chargée sur ${ok[1]} (titre ${ok[2]})`);
console.log('  ok : page sans Node (require/process absents), contexte sécurisé, WebCrypto');
console.log('  ok : service worker actif (mode hors ligne)');
console.log('Application de bureau vérifiée.');
