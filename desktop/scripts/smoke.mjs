/**
 * Tests de démarrage de l'application de bureau (CI Linux sous xvfb, ou local).
 *
 * Construction DE TEST requise (`npm run build:test -w desktop`, crochets `GS_DESKTOP_SMOKE*`
 * compilés) sauf pour `--production` :
 *
 *   node desktop/scripts/smoke.mjs [exécutable]
 *       poste principal : l'application démarre le serveur, ouvre sa fenêtre sur
 *       https://127.0.0.1:<port> (CA locale épinglée), vérifie la page puis quitte.
 *   node desktop/scripts/smoke.mjs --secondaire [exécutable]
 *       poste secondaire : un serveur (exécutable SEA) est démarré à part, sa CA est épinglée et
 *       la fenêtre doit charger https://localhost:<port> en ne faisant confiance qu'à cette CA.
 *   node desktop/scripts/smoke.mjs --ca-etrangere [exécutable]
 *       contre-épreuve : la CA épinglée est celle d'un autre serveur → le chargement doit échouer.
 *   node desktop/scripts/smoke.mjs --imposteur [--ipv6] [exécutable]
 *       RT3-01 : un faux serveur occupe déjà les ports (127.0.0.1, ou ::1 avec --ipv6) et répond
 *       200 à /api/v1/health → l'application doit refuser de démarrer et ne rien lui demander.
 *   node desktop/scripts/smoke.mjs --serveur-altere [exécutable]
 *       RT3-07 : exécutable serveur modifié (un octet ajouté) → refus de le lancer.
 *
 *   node desktop/scripts/smoke.mjs --mise-a-jour [exécutable]
 *       ADR 0081 : faux serveur de versions HTTPS local (certificat de test accepté par la seule
 *       construction de test, clé de signature jetable) : détection de la plus haute version
 *       signée, refus d'une signature invalide, d'un retour en arrière (version du manifeste ≠
 *       étiquette, versions inférieures), d'une redirection hors liste blanche et d'un fichier
 *       d'empreinte différente ; téléchargement via redirection. Exige ssh-keygen et openssl.
 *
 *   node desktop/scripts/smoke.mjs --production <exécutable empaqueté>
 *       paquet LIVRÉ (construction normale) : aucun crochet de test dans `app.asar` (RT3-04) et
 *       refus de `--remote-debugging-port`, `--js-flags`, `--proxy-server` (RT3-05) sans
 *       ouvrir le port de débogage. Prouve aussi que le binaire livré démarre (runtime renforcé
 *       macOS, RT3-06).
 *
 * Prérequis : Electron téléchargé (`npm run electron:install -w desktop`) et le serveur
 * (`npm run build:sea`, ou `node` >= 22.22 sans exécutable empaqueté).
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer as createHttpServer, get } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createRequire } from 'node:module';
import { connect, createServer } from 'node:net';
import { clearInterval, setInterval } from 'node:timers';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const flags = new Set(process.argv.slice(2).filter((a) => a.startsWith('--')));
const packaged = process.argv.slice(2).find((a) => !a.startsWith('--'));
const SEA_NAME = process.platform === 'win32' ? 'gestion-stock.exe' : 'gestion-stock';
const SEA = join(ROOT, '..', 'packaging', 'sea', 'dist', SEA_NAME);

function freePort(host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, host, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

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

function portOpen(port) {
  return new Promise((resolve) => {
    const s = connect({ host: '127.0.0.1', port });
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
  });
}

function die(message, output = '') {
  if (output) console.error(output.split('\n').slice(-60).join('\n'));
  console.error(`Échec : ${message}`);
  process.exit(1);
}

const electron = packaged ?? require('electron');
const baseArgs = packaged ? [] : [ROOT];
// Sandbox du système (Chromium) : indisponible en root ou si les espaces de noms sont bloqués.
if (process.getuid?.() === 0 || process.env.GS_SMOKE_NO_SANDBOX === '1') {
  baseArgs.push('--no-sandbox');
}

// ------------------------------------------------------------------ paquet livré (production)

if (flags.has('--production')) {
  if (!packaged) die('--production exige le chemin de l’exécutable empaqueté');
  const asarPath = [
    join(dirname(packaged), 'resources', 'app.asar'),
    join(dirname(packaged), '..', 'Resources', 'app.asar'),
  ].find((p) => existsSync(p));
  if (asarPath) {
    const asar = require('@electron/asar');
    const main = asar.extractFile(asarPath, 'dist/main.cjs').toString('utf8');
    const hooks = main.match(/GS_DESKTOP_SMOKE\w*|GS_DESKTOP_USER_DATA/g);
    if (hooks) die(`crochets de test présents dans le paquet livré : ${[...new Set(hooks)]}`);
    if (!/[0-9a-f]{64}/.test(main)) die('empreinte de l’exécutable serveur absente de main.cjs');
    console.log(`  ok : aucun crochet de test dans ${asarPath} ; empreinte du serveur embarquée`);
  } else {
    console.log('  (app.asar non accessible pour ce format : contrôle des crochets ignoré)');
  }
  const debugPort = await freePort();
  const cases = [
    [`--remote-debugging-port=${debugPort}`],
    ['--js-flags=--allow-natives-syntax'],
    ['--proxy-server=http://127.0.0.1:9'],
    ['--inconnu'],
  ];
  for (const extra of cases) {
    const env = { ...process.env, CI: 'true', GS_DESKTOP_SMOKE: '1' };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(packaged, [...baseArgs, ...extra], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (c) => (output += c));
    child.stderr.on('data', (c) => (output += c));
    let debugOpened = false;
    const poll = setInterval(async () => {
      if (await portOpen(debugPort)) debugOpened = true;
    }, 100);
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    const code = await new Promise((resolve) => child.on('exit', (c) => resolve(c)));
    clearTimeout(timer);
    clearInterval(poll);
    if (debugOpened) die(`port de débogage ouvert avec ${extra}`, output);
    if (code !== 3 || !output.includes('GS_DESKTOP_LAUNCH_REFUSED')) {
      die(`lancement avec ${extra} non refusé (code ${code})`, output);
    }
    if (output.includes('GS_DESKTOP_SMOKE')) die('crochet de test actif', output);
    console.log(`  ok : ${extra.join(' ')} refusé (code 3), port de débogage fermé`);
  }
  console.log('Paquet livré vérifié.');
  process.exit(0);
}

// ------------------------------------------------------------------ mises à jour (ADR 0081)

/** Exécute l'application de test en mode « recherche de mise à jour » et renvoie son résultat. */
async function runUpdateCheck(env) {
  const child = spawn(electron, baseArgs, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (c) => (output += c));
  child.stderr.on('data', (c) => (output += c));
  const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
  await new Promise((resolve) => child.on('exit', resolve));
  clearTimeout(timer);
  const m = /GS_DESKTOP_SMOKE_MAJ (\{.*\})/.exec(output);
  if (!m) die('résultat de la recherche de mise à jour absent', output);
  return JSON.parse(m[1]);
}

if (flags.has('--mise-a-jour')) {
  const tools = ['ssh-keygen', 'openssl'].filter(
    (t) => spawnSync(t, ['version'], { stdio: 'ignore' }).error !== undefined,
  );
  if (tools.length > 0) {
    console.log(`  (${tools.join(', ')} absent(s) : scénario ignoré)`);
    process.exit(0);
  }
  const dir = mkdtempSync(join(tmpdir(), 'gs-maj-'));
  const NS = 'gestion-stock-mise-a-jour';
  execFileSync('ssh-keygen', [
    '-q',
    '-t',
    'ed25519',
    '-N',
    '',
    '-C',
    'test',
    '-f',
    join(dir, 'cle'),
  ]);
  execFileSync('ssh-keygen', [
    '-q',
    '-t',
    'ed25519',
    '-N',
    '',
    '-C',
    'x',
    '-f',
    join(dir, 'autre'),
  ]);
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '2',
      '-keyout',
      join(dir, 'tls.key'),
      '-out',
      join(dir, 'tls.crt'),
      '-subj',
      '/CN=127.0.0.1',
    ],
    { stdio: 'ignore' },
  );
  const cert = readFileSync(join(dir, 'tls.crt'), 'utf8');
  const pub = readFileSync(join(dir, 'cle.pub'), 'utf8').trim();
  const sign = (text, key = 'cle') => {
    const file = join(dir, `m-${randomBytes(4).toString('hex')}.json`);
    writeFileSync(file, text);
    execFileSync('ssh-keygen', ['-q', '-Y', 'sign', '-f', join(dir, key), '-n', NS, file], {
      stdio: 'ignore',
    });
    return readFileSync(`${file}.sig`, 'utf8');
  };
  const current = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
  const [maj, min] = current.split('.').map(Number);
  const v = (dMinor) => `${maj}.${min + dMinor}.0`;
  const older = min > 0 ? `${maj}.${min - 1}.0` : '0.0.1';
  const platformKey =
    process.platform === 'win32'
      ? 'win-x64'
      : process.platform === 'darwin'
        ? `mac-${process.arch}`
        : 'linux-x64';
  const assetName = (version) => {
    const base = `GestionStock-Application-${version}`;
    return {
      'win-x64': `${base}-win-x64.exe`,
      'mac-arm64': `${base}-mac-arm64.zip`,
      'mac-x64': `${base}-mac-x64.zip`,
      'linux-x64': `${base}-linux-x86_64.AppImage`,
    }[platformKey];
  };
  const payload = randomBytes(256 * 1024);
  const manifest = (version, { content = payload } = {}) =>
    JSON.stringify({
      format: 1,
      application: 'fr.gestion-stock.bureau',
      version,
      date: '2026-12-18',
      notes: 'Notes de test',
      fichiers: {
        [platformKey]: {
          nom: assetName(version),
          taille: content.length,
          sha256: createHash('sha256').update(content).digest('hex'),
        },
      },
    });

  // Scénario courant du faux serveur : { tags, files: { '<tag>/<nom>': contenu | {redirect} } }.
  let scenario = { tags: [], files: {} };
  const requests = [];
  const srv = createHttpsServer({ key: readFileSync(join(dir, 'tls.key')), cert }, (req, res) => {
    requests.push({ url: req.url, ua: req.headers['user-agent'], cookie: req.headers.cookie });
    const port = srv.address().port;
    if (req.url === '/releases') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(scenario.tags.map((t) => ({ tag_name: t, draft: false }))));
      return;
    }
    if (req.url.startsWith('/objets/')) {
      const body = scenario.files[decodeURIComponent(req.url.slice('/objets/'.length))];
      res.writeHead(200);
      res.end(body);
      return;
    }
    const key = decodeURIComponent(req.url.replace(/^\/download\//, ''));
    const entry = scenario.files[key];
    if (entry === undefined) {
      res.writeHead(404);
      res.end();
    } else if (entry.redirect) {
      res.writeHead(302, { location: entry.redirect.replace('PORT', port) });
      res.end();
    } else if (key.endsWith('.json') || key.endsWith('.sig')) {
      res.writeHead(200);
      res.end(entry);
    } else {
      // Installateur : redirection vers le « stockage » (même origine autorisée).
      res.writeHead(302, {
        location: `https://127.0.0.1:${port}/objets/${encodeURIComponent(key)}`,
      });
      res.end();
    }
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const base = `https://127.0.0.1:${srv.address().port}/`;
  const updateEnv = {
    ...process.env,
    GS_DESKTOP_SMOKE: '1',
    GS_DESKTOP_USER_DATA: join(dir, 'donnees'),
    GS_DESKTOP_SMOKE_MAJ_URL: base,
    GS_DESKTOP_SMOKE_MAJ_CLE: pub,
    GS_DESKTOP_SMOKE_MAJ_CERT: new X509Certificate(cert).fingerprint256,
  };
  delete updateEnv.ELECTRON_RUN_AS_NODE;
  const signed = (tag, version, opts) => {
    const m = manifest(version, opts);
    return { [`${tag}/mise-a-jour.json`]: m, [`${tag}/mise-a-jour.json.sig`]: sign(m) };
  };
  const check = (cond, message, result) => {
    if (!cond) {
      srv.close();
      die(`${message} : ${JSON.stringify(result)}`);
    }
  };

  // A : plus haute version valide choisie ; retour en arrière déguisé, signature altérée et
  //     autre clé écartés ; téléchargement par redirection vérifié.
  const bad = manifest(v(5));
  const otherKey = manifest(v(4));
  scenario = {
    tags: [`v${older}`, `v${v(1)}`, `v${v(4)}`, `v${v(5)}`, 'v99.0.0'],
    files: {
      ...signed('v99.0.0', older),
      [`v${v(5)}/mise-a-jour.json`]: bad.replace('Notes de test', 'Notes piégées'),
      [`v${v(5)}/mise-a-jour.json.sig`]: sign(bad),
      [`v${v(4)}/mise-a-jour.json`]: otherKey,
      [`v${v(4)}/mise-a-jour.json.sig`]: sign(otherKey, 'autre'),
      ...signed(`v${v(1)}`, v(1)),
      [`v${v(1)}/${assetName(v(1))}`]: payload,
      ...signed(`v${older}`, older),
    },
  };
  let r = await runUpdateCheck(updateEnv);
  check(r.version === v(1), 'A : version proposée inattendue', r);
  check(r.telechargement === 'ok', 'A : téléchargement vérifié attendu', r);
  check(
    r.rejets.some((x) => /^v99\.0\.0 : version du manifeste/.test(x)),
    'A : retour en arrière accepté',
    r,
  );
  check(
    r.rejets.some((x) => x.startsWith(`v${v(5)} : signature refusée`)),
    'A : signature altérée acceptée',
    r,
  );
  check(
    r.rejets.some((x) => /autre clé/.test(x)),
    'A : autre clé acceptée',
    r,
  );
  check(
    !requests.some((q) => q.url.startsWith(`/download/v${older}/`)),
    'A : version inférieure demandée',
    r,
  );
  check(
    requests.every((q) => q.ua === 'GestionStock-MiseAJour' && q.cookie === undefined),
    'A : User-Agent ou cookie inattendu',
    requests,
  );
  console.log(
    `  ok : ${v(1)} proposée et téléchargée (redirection) ; retour en arrière, signature altérée, autre clé refusés`,
  );

  // B : uniquement des versions inférieures ou égales signées, une supérieure sans signature.
  scenario = {
    tags: [`v${current}`, `v${older}`, `v${v(2)}`],
    files: {
      ...signed(`v${current}`, current),
      ...signed(`v${older}`, older),
      [`v${v(2)}/mise-a-jour.json`]: manifest(v(2)),
    },
  };
  r = await runUpdateCheck(updateEnv);
  check(r.version === null && !r.erreur, 'B : aucune version ne devait être proposée', r);
  check(
    r.rejets.some((x) => x.startsWith(`v${v(2)} : manifeste signé absent`)),
    'B : sans signature',
    r,
  );
  console.log('  ok : version non signée, égale ou inférieure jamais proposée');

  // C : redirection vers un hôte hors liste blanche refusée ; fichier d'empreinte différente refusé.
  scenario = {
    tags: [`v${v(3)}`, `v${v(1)}`],
    files: {
      [`v${v(3)}/mise-a-jour.json`]: { redirect: 'https://localhost:PORT/download/x' },
      ...signed(`v${v(1)}`, v(1)),
      [`v${v(1)}/${assetName(v(1))}`]: Buffer.concat([payload.subarray(1), Buffer.from([0])]),
    },
  };
  r = await runUpdateCheck(updateEnv);
  check(
    r.rejets.some((x) => /redirection refusée vers localhost/.test(x)),
    'C : redirection acceptée',
    r,
  );
  check(
    /^erreur : empreinte SHA-256 différente/.test(r.telechargement ?? ''),
    'C : fichier altéré accepté',
    r,
  );
  console.log('  ok : redirection hors liste blanche et fichier altéré refusés');

  srv.close();
  rmSync(dir, { recursive: true, force: true });
  console.log('Mises à jour vérifiées.');
  process.exit(0);
}

// ------------------------------------------------------------------ construction de test

const foreignCa = flags.has('--ca-etrangere');
const secondary = foreignCa || flags.has('--secondaire');
const impostor = flags.has('--imposteur');
const tampered = flags.has('--serveur-altere');
const userData = mkdtempSync(join(tmpdir(), 'gs-bureau-'));
const servers = [];

/** Démarre un serveur (exécutable SEA) de test et renvoie ses ports et le PEM de sa CA. */
async function startTestServer(name) {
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
  servers.push(spawn(SEA, args, { stdio: 'ignore' }));
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const caPem = await fetchText(`http://127.0.0.1:${port}/ca.crt`).catch(() => null);
    if (caPem) return { httpsPort, caPem };
  }
  throw new Error('serveur du test injoignable');
}

/** RT3-01 : faux serveur qui répond 200 partout (comme imposteur.mjs du rapport). */
async function startImpostor(host, ports) {
  const hits = [];
  for (const port of ports) {
    const srv = createHttpServer((req, res) => {
      hits.push(`${req.method} ${req.url}`);
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(req.url === '/api/v1/health' ? '{"status":"ok"}' : '<form>Connexion</form>');
    });
    const ok = await new Promise((resolve) => {
      srv.once('error', () => resolve(false));
      srv.listen(port, host, () => resolve(true));
    });
    if (!ok) return null;
    servers.push({ kill: () => srv.close() });
  }
  return hits;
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
const httpPort = await freePort();
const httpsPort = await freePort();
let impostorHits = null;
if (impostor) {
  const host = flags.has('--ipv6') ? '::1' : '127.0.0.1';
  impostorHits = await startImpostor(host, [httpPort, httpsPort]);
  if (!impostorHits) {
    console.log(`  (adresse ${host} indisponible ici : cas ignoré)`);
    process.exit(0);
  }
}
let alteredServer;
if (tampered) {
  alteredServer = join(userData, SEA_NAME);
  copyFileSync(SEA, alteredServer);
  appendFileSync(alteredServer, Buffer.from([0]));
}
const env = {
  ...process.env,
  GS_DESKTOP_SMOKE: '1',
  GS_DESKTOP_USER_DATA: userData,
  GS_DESKTOP_SMOKE_HTTP_PORT: String(httpPort),
  GS_DESKTOP_SMOKE_HTTPS_PORT: String(httpsPort),
  ELECTRON_ENABLE_LOGGING: '1',
  ...(smokeConfig ? { GS_DESKTOP_SMOKE_CONFIG: smokeConfig } : {}),
  ...(alteredServer ? { GS_DESKTOP_SMOKE_SERVER: alteredServer } : {}),
};
delete env.ELECTRON_RUN_AS_NODE;

console.log(`Démarrage : ${electron} ${baseArgs.join(' ')}`);
const child = spawn(electron, baseArgs, { env, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
child.stdout.on('data', (c) => (output += c));
child.stderr.on('data', (c) => (output += c));
const timer = setTimeout(() => child.kill('SIGKILL'), 150_000);
const code = await new Promise((resolve) => child.on('exit', (c) => resolve(c ?? 1)));
clearTimeout(timer);
for (const srv of servers) srv.kill();
await new Promise((r) => setTimeout(r, 500));
rmSync(userData, { recursive: true, force: true });

if (!output.includes('GS_DESKTOP_SMOKE')) {
  die('crochets de test absents : construire avec `npm run build:test -w desktop`', output);
}
const ok =
  /GS_DESKTOP_SMOKE_OK url=(\S+) titre=(".*?") page=\[undefined undefined true object actif\]/.exec(
    output,
  );
if (foreignCa) {
  const refused = !ok && /GS_DESKTOP_SMOKE_FAIL chargement impossible/.test(output);
  if (!refused) die('un certificat non émis par la CA épinglée a été accepté.', output);
  console.log('  ok : certificat d’une CA non épinglée refusé (chargement impossible)');
  process.exit(0);
}
if (impostor) {
  const refused = !ok && /GS_DESKTOP_SMOKE_FAIL[\s\S]*port du stock/.test(output);
  const pageRequested = impostorHits.some((h) => !h.startsWith('GET /api/v1/health'));
  if (!refused || pageRequested) {
    die(`faux serveur accepté (requêtes reçues : ${impostorHits.join(', ') || 'aucune'})`, output);
  }
  console.log(
    `  ok : ports occupés par un autre programme → démarrage refusé, aucune page demandée`,
  );
  process.exit(0);
}
if (tampered) {
  if (ok || !/GS_DESKTOP_SMOKE_FAIL[\s\S]*Contrôle d’intégrité/.test(output)) {
    die('exécutable serveur modifié lancé', output);
  }
  console.log('  ok : exécutable serveur modifié → lancement refusé (contrôle d’intégrité)');
  process.exit(0);
}
if (code !== 0 || !ok) die(`test de démarrage (code ${code})`, output);
const expected = secondary ? 'https://localhost:' : `https://127.0.0.1:${httpsPort}/`;
if (!ok[1].startsWith(expected)) die(`adresse inattendue : ${ok[1]} (attendu ${expected})`);
console.log(`  ok : fenêtre chargée sur ${ok[1]} (titre ${ok[2]})`);
console.log('  ok : page sans Node (require/process absents), contexte sécurisé, WebCrypto');
console.log('  ok : service worker actif (mode hors ligne)');
console.log('Application de bureau vérifiée.');
