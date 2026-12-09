/**
 * Régressions de la revue red team n° 3 (docs/securite/rapport-redteam-3.md). Les scénarios qui
 * exigent Electron (faux serveur sur la boucle locale, exécutable altéré, commutateurs du paquet
 * livré) sont rejoués par `scripts/smoke.mjs` en CI.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createServer as createTcpServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Keystore } from '../../server/src/crypto/keystore.js';
import { ensureCa, type LocalCa } from '../../server/src/tls/ca.js';
import { certificateNames } from '../../server/src/tls/lan-addresses.js';
import { ensureServerCert } from '../../server/src/tls/server-cert.js';
import { verificationCode } from '../../server/src/tls/verification-code.js';
import { nodeBundleOptions } from '../scripts/node-bundle.mjs';
import { DANGEROUS_SWITCHES, refusedArguments } from '../src/args.js';
import { appUrl, parseDesktopConfig } from '../src/config.js';
import {
  connecterPostePrincipal,
  ERREUR_CODE_DIFFERENT,
  ERREUR_CODE_FORME,
} from '../src/connexion.js';
import { candidateHosts, isVirtualInterface } from '../src/discovery.js';
import { detectLegacyService } from '../src/legacy.js';
import { busyPorts, readLocalCa, verifyExecutable } from '../src/local-trust.js';
import { externalLinkToOpen } from '../src/navigation.js';
import { checkHttps, discover } from '../src/net-client.js';

const dirs: string[] = [];
const servers: Server[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

interface Cabinet {
  ca: LocalCa;
  leaf: { certPem: string; keyPem: string };
}

/** CA + certificat serveur produits par le code du serveur (comme le vrai poste principal). */
async function cabinet(hostname: string): Promise<Cabinet> {
  const dir = tempDir('gs-rt3-pki-');
  const keystore = Keystore.random();
  const ca = await ensureCa(dir, keystore, new Date(), hostname);
  const cert = await ensureServerCert(
    dir,
    ca,
    certificateNames({ hostname }),
    new Date(),
    keystore,
  );
  return { ca, leaf: { certPem: cert.certPem, keyPem: cert.keyPem } };
}

function listen(server: Server): Promise<number> {
  servers.push(server);
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)),
  );
}

/** Poste (vrai ou faux) : `/ca.crt` en clair, `/api/v1/health` en HTTPS signé par sa CA. */
async function poste(c: Cabinet): Promise<{ caPort: number; httpsPort: number }> {
  const caPort = await listen(
    createHttpServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/x-x509-ca-cert' });
      res.end(c.ca.certPem);
    }),
  );
  const httpsPort = await listen(
    createHttpsServer({ key: c.leaf.keyPem, cert: c.leaf.certPem }, (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"status":"ok"}');
    }),
  );
  return { caPort, httpsPort };
}

let vrai: Cabinet;
let attaquant: Cabinet;

beforeAll(async () => {
  vrai = await cabinet('pc-accueil');
  attaquant = await cabinet('pc-accueil');
}, 60_000);

afterAll(() => {
  for (const s of servers) s.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('RT3-03 : poste secondaire, code de vérification saisi', () => {
  it('rejoue la preuve : le faux principal (sa CA, son HTTPS) est refusé avec le vrai code', async () => {
    const faux = await poste(attaquant);
    const address = { host: '127.0.0.1', ...faux };
    // Avant : CA récupérée, HTTPS valide avec la CA de l'attaquant, épinglage sur un clic.
    expect(await checkHttps(address, attaquant.ca.certPem)).toBe(true);
    expect(await discover(['127.0.0.1'], faux.caPort)).toEqual(['127.0.0.1']);
    // Après : l'utilisateur saisit le code lu sur le VRAI poste principal → refus, rien d'épinglé.
    const r = await connecterPostePrincipal(address, verificationCode(vrai.ca.fingerprintSha256)!);
    expect(r).toEqual({ ok: false, erreur: ERREUR_CODE_DIFFERENT });
  });

  it('accepte le vrai poste avec son code (saisie tolérante), configuration épinglée', async () => {
    const ok = await poste(vrai);
    const code = verificationCode(vrai.ca.fingerprintSha256)!.toLowerCase().replace(/-/g, ' ');
    const r = await connecterPostePrincipal({ host: '127.0.0.1', ...ok }, code);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config).toMatchObject({ mode: 'secondaire', host: '127.0.0.1' });
    expect(parseDesktopConfig(r.config)).toEqual(r.config);
  });

  it('code mal formé : aucune requête réseau', async () => {
    let calls = 0;
    const deps = {
      fetchCa: () => (calls++, Promise.reject(new Error('inattendu'))),
      checkHttps: () => (calls++, Promise.resolve(true)),
    };
    const address = { host: '127.0.0.1', caPort: 1, httpsPort: 1 };
    expect(await connecterPostePrincipal(address, '1234', deps)).toEqual({
      ok: false,
      erreur: ERREUR_CODE_FORME,
    });
    expect(calls).toBe(0);
  });

  it('même code mais HTTPS servi par une autre CA : refusé', async () => {
    const caPort = (await poste(vrai)).caPort; // /ca.crt du vrai poste…
    const { httpsPort } = await poste(attaquant); // …mais HTTPS intercepté par l'attaquant.
    const r = await connecterPostePrincipal(
      { host: '127.0.0.1', caPort, httpsPort },
      verificationCode(vrai.ca.fingerprintSha256)!,
    );
    expect(r.ok).toBe(false);
  });
});

describe('RT3-01 : le poste principal ne fait confiance qu’à son serveur', () => {
  it('fenêtre sur https://127.0.0.1 (jamais http://localhost)', () => {
    const c = parseDesktopConfig({ version: 1, mode: 'principal' })!;
    expect(appUrl(c)).toBe('https://127.0.0.1:8443/');
  });

  it('contrôle HTTPS : un imposteur avec une autre CA est refusé', async () => {
    const faux = await poste(attaquant);
    expect(
      await checkHttps(
        { host: '127.0.0.1', caPort: 0, httpsPort: faux.httpsPort },
        vrai.ca.certPem,
      ),
    ).toBe(false);
  });

  it('ports déjà occupés détectés (127.0.0.1)', async () => {
    const tcp = createTcpServer();
    const port = await new Promise<number>((resolve) =>
      tcp.listen(0, '127.0.0.1', () => resolve((tcp.address() as AddressInfo).port)),
    );
    try {
      expect(await busyPorts([port])).toContain(`127.0.0.1:${port}`);
    } finally {
      tcp.close();
    }
  });

  it('CA locale : seule celle annoncée par notre processus enfant est acceptée', () => {
    const dataDir = tempDir('gs-rt3-data-');
    mkdirSync(join(dataDir, 'tls'));
    writeFileSync(join(dataDir, 'tls', 'ca.crt'), vrai.ca.certPem);
    expect(readLocalCa(dataDir, vrai.ca.fingerprintSha256).ok).toBe(true);
    expect(readLocalCa(dataDir, attaquant.ca.fingerprintSha256).ok).toBe(false);
    expect(readLocalCa(tempDir('gs-rt3-vide-'), vrai.ca.fingerprintSha256).ok).toBe(false);
  });
});

describe('RT3-02 : service 0.1.x', () => {
  it('le mode « service-local » non authentifié n’existe plus', () => {
    expect(parseDesktopConfig({ version: 1, mode: 'service-local', httpPort: 8080 })).toBeNull();
  });

  it('C:\\ProgramData\\GestionStock (créable par tout utilisateur) n’est plus un marqueur', () => {
    const env = { ProgramData: 'C:\\ProgramData', ProgramFiles: 'C:\\Program Files' };
    expect(detectLegacyService('win32', env, (p) => p.startsWith('C:\\ProgramData'))).toBe(false);
    expect(detectLegacyService('win32', env, (p) => p.endsWith('GestionStockService.exe'))).toBe(
      true,
    );
  });
});

describe('RT3-04 : crochets de test absents des paquets livrés', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const bundle = async (testHooks: boolean): Promise<string> => {
    const result = await build({
      ...nodeBundleOptions({ version: '0.0.0', testHooks, serverSha256: 'a'.repeat(64) }),
      entryPoints: [join(root, 'src', 'main.ts')],
      write: false,
      logLevel: 'silent',
    });
    return result.outputFiles[0]!.text;
  };

  it('construction normale : aucune variable GS_DESKTOP_SMOKE* ni GS_DESKTOP_USER_DATA', async () => {
    const shipped = await bundle(false);
    expect(shipped).not.toMatch(/GS_DESKTOP_SMOKE|GS_DESKTOP_USER_DATA|executeJavaScript/);
    expect(shipped).toContain('a'.repeat(64)); // empreinte du serveur embarquée (RT3-07)
    expect(await bundle(true)).toMatch(/GS_DESKTOP_SMOKE_CONFIG/);
  }, 30_000);
});

describe('RT3-05 : arguments de lancement en liste blanche', () => {
  const policy = { platform: 'win32' as NodeJS.Platform, testHooks: false };

  it('accepte le lancement normal et à l’ouverture de session', () => {
    expect(refusedArguments([], policy)).toEqual([]);
    expect(refusedArguments(['--hidden'], policy)).toEqual([]);
    expect(refusedArguments(['-psn_0_1234'], { ...policy, platform: 'darwin' })).toEqual([]);
    expect(refusedArguments(['--no-sandbox'], { ...policy, platform: 'linux' })).toEqual([]);
  });

  it('refuse débogage, drapeaux V8, proxy, résolution, arguments inconnus', () => {
    for (const arg of [
      '--remote-debugging-port=9222',
      '--remote-debugging-pipe',
      '--js-flags=--allow-natives-syntax',
      '--proxy-server=http://x',
      '--host-resolver-rules=MAP * 1.2.3.4',
      '--ignore-certificate-errors',
      '--inspect=9229',
      '--renderer-cmd-prefix=calc',
      'fichier.txt',
      '-psn_0_1',
    ]) {
      expect(refusedArguments([arg], policy)).toEqual([arg]);
    }
    expect(refusedArguments(['--no-sandbox'], policy)).toEqual(['--no-sandbox']);
    expect(DANGEROUS_SWITCHES).toContain('remote-debugging-port');
  });
});

describe('RT3-07 : intégrité de l’exécutable serveur', () => {
  it('empreinte SHA-256 vérifiée ; un octet ajouté est refusé', async () => {
    const exe = join(tempDir('gs-rt3-exe-'), 'gestion-stock');
    writeFileSync(exe, 'serveur');
    const sha = createHash('sha256').update('serveur').digest('hex');
    expect(await verifyExecutable(exe, sha)).toBeNull();
    appendFileSync(exe, '\0');
    expect(await verifyExecutable(exe, sha)).toMatch(/modifié/);
    expect(await verifyExecutable(exe, '')).toMatch(/absente/);
    expect(await verifyExecutable(`${exe}-absent`, sha)).toMatch(/introuvable/);
  });
});

describe('RT3-09 : liens externes', () => {
  it('HTTPS seulement (le HTTP en clair n’est plus ouvert)', () => {
    const origin = 'https://127.0.0.1:8443';
    expect(externalLinkToOpen('http://192.168.1.66/hameçonnage', origin)).toBeNull();
    expect(externalLinkToOpen('https://ansm.sante.fr/', origin)).toBe('https://ansm.sante.fr/');
  });
});

describe('RT3-12 : recherche réseau sans interfaces virtuelles', () => {
  const nic = (address: string, mac: string): never[] =>
    [{ address, family: 'IPv4', internal: false, mac }] as never[];

  it('ignore VPN, Docker, machines virtuelles, WSL ; garde la carte réseau du cabinet', () => {
    const hosts = candidateHosts({
      eth0: nic('192.168.1.20', '3c:52:82:11:22:33'),
      docker0: nic('172.17.0.1', '02:42:ac:11:00:02'),
      'vEthernet (WSL)': nic('172.28.0.1', '00:15:5d:01:02:03'),
      tun0: nic('10.8.0.2', '00:00:00:00:00:00'),
      'Ethernet 3': nic('10.20.0.5', '00:50:56:c0:00:08'),
      utun4: nic('10.66.0.2', ''),
    });
    expect(new Set(hosts.map((h) => h.split('.').slice(0, 3).join('.')))).toEqual(
      new Set(['192.168.1']),
    );
    expect(isVirtualInterface('Wi-Fi', { mac: 'a4:83:e7:00:11:22' })).toBe(false);
    expect(isVirtualInterface('en0', { mac: 'a4:83:e7:00:11:22' })).toBe(false);
  });
});
