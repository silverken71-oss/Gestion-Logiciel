import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPrivateIPv4, parseServerAddress } from '../src/address.js';
import { appOrigin, appUrl, parseDesktopConfig } from '../src/config.js';
import { candidateHosts } from '../src/discovery.js';
import { detectLegacyService } from '../src/legacy.js';
import {
  externalLinkToOpen,
  isAllowedNavigation,
  isPermissionAllowed,
  WIZARD_ORIGIN,
} from '../src/navigation.js';
import { readServerLine, resolveServerCommand, serverArgs } from '../src/server-command.js';

/** URL « javascript: » construite (la règle no-script-url vise le code, pas les données de test). */
const SCRIPT_URL = ['javascript', 'alert(1)'].join(':');

describe('adresse du poste principal', () => {
  it.each([
    ['PC-Accueil', 'pc-accueil', 8443],
    ['pc-accueil.local', 'pc-accueil.local', 8443],
    ['  192.168.1.20 ', '192.168.1.20', 8443],
    ['https://pc-accueil.local:9443/stock?x=1', 'pc-accueil.local', 9443],
    ['10.0.0.5:8443', '10.0.0.5', 8443],
  ])('accepte « %s »', (input, host, port) => {
    expect(parseServerAddress(input)).toEqual({
      ok: true,
      address: { host, httpsPort: port, caPort: 8080 },
    });
  });

  it.each([
    '',
    '8.8.8.8',
    'ftp://pc',
    SCRIPT_URL,
    'user:mdp@pc-accueil',
    '[fe80::1]',
    'pc_accueil',
    'pc-accueil:0',
    'pc-accueil:70000',
    'pc-accueil:abc',
    '-pc',
    '192.168.1',
    'a'.repeat(400),
  ])('refuse « %s »', (input) => {
    expect(parseServerAddress(input).ok).toBe(false);
  });

  it('plages privées (§5.8)', () => {
    expect(
      ['10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.0.1', '127.0.0.1'].every(isPrivateIPv4),
    ).toBe(true);
    expect(['172.32.0.1', '11.0.0.1', '192.169.0.1', 'pc'].some(isPrivateIPv4)).toBe(false);
  });
});

describe('navigation et permissions de la fenêtre', () => {
  const origin = 'https://pc-accueil.local:8443';

  it('ne navigue que dans l’origine de l’application', () => {
    expect(isAllowedNavigation('https://pc-accueil.local:8443/stock', origin)).toBe(true);
    expect(isAllowedNavigation('https://pc-accueil.local:9443/', origin)).toBe(false);
    expect(isAllowedNavigation('http://pc-accueil.local:8443/', origin)).toBe(false);
    expect(isAllowedNavigation('https://evil.example/', origin)).toBe(false);
    expect(isAllowedNavigation('file:///etc/passwd', origin)).toBe(false);
    expect(isAllowedNavigation('data:text/html,x', origin)).toBe(false);
    expect(isAllowedNavigation('pas une url', origin)).toBe(false);
    expect(isAllowedNavigation(`${WIZARD_ORIGIN}/index.html`, WIZARD_ORIGIN)).toBe(true);
    expect(isAllowedNavigation('gs-app://autre/index.html', WIZARD_ORIGIN)).toBe(false);
  });

  it('propose au navigateur du système les seuls liens HTTPS externes', () => {
    expect(externalLinkToOpen('https://ansm.sante.fr/doc', origin)).toBe(
      'https://ansm.sante.fr/doc',
    );
    expect(externalLinkToOpen('https://pc-accueil.local:8443/x', origin)).toBeNull();
    expect(externalLinkToOpen('file:///C:/Windows/system32/calc.exe', origin)).toBeNull();
    expect(externalLinkToOpen('smb://serveur/partage', origin)).toBeNull();
    expect(externalLinkToOpen(SCRIPT_URL, origin)).toBeNull();
    expect(externalLinkToOpen('https://user:mdp@exemple.fr/', origin)).toBeNull();
    expect(externalLinkToOpen('ms-msdt:/id', origin)).toBeNull();
    expect(externalLinkToOpen('http://exemple.fr/', origin)).toBeNull();
  });

  it('refuse toute permission sauf caméra et presse-papiers pour l’application', () => {
    const page = `${origin}/scan`;
    expect(isPermissionAllowed('media', page, origin, { mediaTypes: ['video'] })).toBe(true);
    expect(isPermissionAllowed('media', page, origin, { mediaTypes: ['audio'] })).toBe(false);
    expect(isPermissionAllowed('media', page, origin, { mediaTypes: ['video', 'audio'] })).toBe(
      false,
    );
    expect(isPermissionAllowed('media', page, origin, {})).toBe(false);
    expect(isPermissionAllowed('clipboard-sanitized-write', page, origin)).toBe(true);
    for (const p of ['geolocation', 'notifications', 'openExternal', 'fullscreen', 'hid']) {
      expect(isPermissionAllowed(p, page, origin)).toBe(false);
    }
    expect(
      isPermissionAllowed('media', 'https://evil.example/', origin, { mediaTypes: ['video'] }),
    ).toBe(false);
    expect(isPermissionAllowed('media', page, null, { mediaTypes: ['video'] })).toBe(false);
  });
});

describe('configuration enregistrée', () => {
  it('poste principal : valeurs par défaut et ports distincts', () => {
    const c = parseDesktopConfig({ version: 1, mode: 'principal' });
    expect(c).toEqual({
      version: 1,
      mode: 'principal',
      autoStart: true,
      httpPort: 8080,
      httpsPort: 8443,
    });
    expect(appUrl(c!)).toBe('https://127.0.0.1:8443/');
    expect(parseDesktopConfig({ version: 1, mode: 'principal', httpPort: 8443 })).toBeNull();
    expect(parseDesktopConfig({ version: 1, mode: 'principal', httpPort: 'x' })).toBeNull();
  });

  it('service 0.1.x : poste secondaire 127.0.0.1 (l’ancien mode non authentifié est refusé)', () => {
    expect(parseDesktopConfig({ version: 1, mode: 'service-local' })).toBeNull();
    const c = parseDesktopConfig({ version: 1, mode: 'principal', httpsPort: 9443 });
    expect(c && appOrigin(c)).toBe('https://127.0.0.1:9443');
  });

  it('refuse une configuration inconnue, d’une autre version ou un poste secondaire altéré', () => {
    expect(parseDesktopConfig(null)).toBeNull();
    expect(parseDesktopConfig({ version: 2, mode: 'principal' })).toBeNull();
    expect(parseDesktopConfig({ version: 1, mode: 'autre' })).toBeNull();
    expect(
      parseDesktopConfig({
        version: 1,
        mode: 'secondaire',
        host: 'evil.example.com:1',
        caPem: 'x',
        caFingerprint: 'AA',
      }),
    ).toBeNull();
  });
});

describe('serveur du poste principal', () => {
  const base = {
    resourcesPath: '/app/resources',
    repoRoot: '/depot',
    exists: () => false,
  };

  it('application installée : exécutable embarqué', () => {
    expect(resolveServerCommand({ ...base, packaged: true, platform: 'win32' }).command).toMatch(
      /server[\\/]gestion-stock\.exe$/,
    );
    expect(resolveServerCommand({ ...base, packaged: true, platform: 'darwin' })).toEqual({
      command: join('/app/resources', 'server', 'gestion-stock'),
      args: [],
    });
  });

  it('développement : exécutable construit sinon serveur TypeScript', () => {
    const built = resolveServerCommand({
      ...base,
      packaged: false,
      platform: 'linux',
      exists: () => true,
    });
    expect(built.command).toBe(join('/depot', 'desktop', 'build', 'server', 'gestion-stock'));
    const sea = resolveServerCommand({
      ...base,
      packaged: false,
      platform: 'linux',
      exists: (p) => p.includes('packaging'),
    });
    expect(sea.command).toBe(join('/depot', 'packaging', 'sea', 'dist', 'gestion-stock'));
    const ts = resolveServerCommand({ ...base, packaged: false, platform: 'linux' });
    expect(ts.command).toBe('node');
    expect(ts.args.at(-1)).toBe(join('/depot', 'server', 'src', 'main.ts'));
  });

  it('arguments : écoute LAN, données du poste', () => {
    expect(serverArgs('/u/donnees', 8080, 8443)).toEqual([
      'start',
      '--data-dir',
      '/u/donnees',
      '--lan',
      '--port',
      '8080',
      '--https-port',
      '8443',
    ]);
  });

  it('lit les adresses et l’empreinte annoncées au démarrage', () => {
    const fp = Array.from({ length: 32 }, () => 'AB').join(':');
    let info = { urls: [] as string[], caFingerprint: null as string | null };
    for (const line of [
      'Gestion des stocks 0.1.1 — données : /x',
      'Adresse : https://pc-accueil.local:8443',
      'Adresse : https://192.168.1.20:8443',
      'Adresse : https://192.168.1.20:8443',
      `Empreinte du certificat de la CA (SHA-256) : ${fp}`,
      `Adresse : ${SCRIPT_URL}`,
    ]) {
      info = readServerLine(info, line);
    }
    expect(info).toEqual({
      urls: ['https://pc-accueil.local:8443', 'https://192.168.1.20:8443'],
      caFingerprint: fp,
    });
  });
});

describe('migration 0.1.x et recherche sur le réseau', () => {
  it('détecte le service installé par les installateurs 0.1.x (fichiers réservés aux administrateurs)', () => {
    const env = { ProgramData: 'C:\\ProgramData', ProgramFiles: 'C:\\Program Files' };
    const seen: string[] = [];
    expect(detectLegacyService('win32', env, (p) => (seen.push(p), false))).toBe(false);
    expect(seen.some((p) => p.includes('GestionStock'))).toBe(true);
    expect(
      detectLegacyService(
        'darwin',
        {},
        (p) => p === '/Library/LaunchDaemons/fr.gestion-stock.plist',
      ),
    ).toBe(true);
    expect(
      detectLegacyService('linux', {}, (p) => p === '/etc/systemd/system/gestion-stock.service'),
    ).toBe(true);
  });

  it('candidats : /24 des interfaces privées, sans soi-même ni boucle locale', () => {
    const hosts = candidateHosts({
      lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }] as never[],
      eth0: [
        { address: '192.168.1.20', family: 'IPv4', internal: false, mac: '3c:52:82:01:02:03' },
      ] as never[],
      wan: [{ address: '82.64.1.2', family: 'IPv4', internal: false }] as never[],
      v6: [{ address: 'fe80::1', family: 'IPv6', internal: false }] as never[],
    });
    expect(hosts).toHaveLength(253);
    expect(hosts).not.toContain('192.168.1.20');
    expect(hosts.every((h) => h.startsWith('192.168.1.'))).toBe(true);
    expect(candidateHosts({}, 10)).toEqual([]);
  });
});
