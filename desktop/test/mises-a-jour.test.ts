/**
 * Mises à jour (ADR 0081) : vérification SSHSIG contre des signatures produites par
 * `ssh-keygen -Y sign` (clés jetables générées ici), manifeste, choix de version (pas de retour
 * en arrière), adresses, chemins d'installation, script d'échange macOS, workflow Release.
 * Le réseau réel (module `net` d'Electron) est rejoué par `scripts/smoke.mjs --mise-a-jour`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { nodeBundleOptions } from '../scripts/node-bundle.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildManifest,
  expectedAssetNames,
  releaseNotes,
} from '../scripts/manifeste-mise-a-jour.mjs';
import { refusedArguments, UPDATED_ARG } from '../src/args.js';
import { embeddedKeyLine, parseSshPublicKey, SshSigError, verifySshSig } from '../src/sshsig.js';
import {
  APP_ID,
  assetUrl,
  candidateTags,
  cleanNotes,
  expectedAssetName,
  findUpdate,
  GITHUB_SOURCE,
  HttpStatusError,
  isAllowedUrl,
  MAX_CANDIDATES,
  parseManifest,
  parseTag,
  parseVersion,
  platformKey,
  PLATFORM_KEYS,
  SIGNATURE_NAMESPACE,
  verifyManifest,
  type UpdateSource,
} from '../src/update-manifest.js';
import {
  appImageTarget,
  isTransientMacLocation,
  MAC_SWAP_SCRIPT,
  macBundleFromExe,
  parseCdHash,
  verifyFile,
  WINDOWS_INSTALLER_ARGS,
} from '../src/update-install.js';
import { DEFAULT_UPDATE_PREFS, parseUpdatePrefs } from '../src/update-prefs.js';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const HAS_SSH_KEYGEN = spawnSync('ssh-keygen', ['-?'], { stdio: 'ignore' }).error === undefined;
const CLIENT_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAkGEiNdwoCC6Yj7HROlR54wK45sV2NOh7NWtps5anPJ gestion-stock-mise-a-jour';

const root = mkdtempSync(join(tmpdir(), 'gs-maj-test-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

interface TestKey {
  file: string;
  pub: string;
}

let counter = 0;
function newKey(): TestKey {
  const file = join(root, `cle-${counter++}`);
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'test', '-f', file]);
  return { file, pub: readFileSync(`${file}.pub`, 'utf8').trim() };
}

function sign(
  key: TestKey,
  data: Uint8Array | string,
  namespace = SIGNATURE_NAMESPACE,
  extra: string[] = [],
): string {
  const file = join(root, `donnees-${counter++}`);
  writeFileSync(file, data);
  execFileSync(
    'ssh-keygen',
    ['-q', '-Y', 'sign', '-f', key.file, '-n', namespace, ...extra, file],
    {
      stdio: 'ignore',
    },
  );
  return readFileSync(`${file}.sig`, 'utf8');
}

/** Remplace un octet au milieu du blob base64 de la signature. */
function tamperSignature(armored: string, offsetFromEnd: number): string {
  const lines = armored.trim().split('\n');
  const blob = Buffer.from(lines.slice(1, -1).join(''), 'base64');
  blob[blob.length - offsetFromEnd]! ^= 0x01;
  const b64 = blob
    .toString('base64')
    .match(/.{1,70}/g)!
    .join('\n');
  return `${lines[0]}\n${b64}\n${lines.at(-1)}\n`;
}

describe.skipIf(!HAS_SSH_KEYGEN)('SSHSIG : signatures de ssh-keygen -Y sign', () => {
  let key: TestKey;
  let other: TestKey;
  const message = Buffer.from('{"version":"1.0.0"}\n');
  let signature: string;

  beforeAll(() => {
    key = newKey();
    other = newKey();
    signature = sign(key, message);
  });

  it('accepte la signature exacte (clé et namespace attendus)', () => {
    expect(() =>
      verifySshSig(message, signature, parseSshPublicKey(key.pub), SIGNATURE_NAMESPACE),
    ).not.toThrow();
  });

  it('refuse un message modifié', () => {
    const changed = Buffer.from('{"version":"0.0.1"}\n');
    expect(() =>
      verifySshSig(changed, signature, parseSshPublicKey(key.pub), SIGNATURE_NAMESPACE),
    ).toThrow(/signature invalide/);
  });

  it('refuse une signature altérée (octet de la signature Ed25519)', () => {
    const bad = tamperSignature(signature, 5);
    expect(() =>
      verifySshSig(message, bad, parseSshPublicKey(key.pub), SIGNATURE_NAMESPACE),
    ).toThrow(SshSigError);
  });

  it('refuse une signature d’une autre clé', () => {
    const foreign = sign(other, message);
    expect(() =>
      verifySshSig(message, foreign, parseSshPublicKey(key.pub), SIGNATURE_NAMESPACE),
    ).toThrow(/autre clé/);
  });

  it('refuse un autre namespace (même clé)', () => {
    const wrongNs = sign(key, message, 'file');
    expect(() =>
      verifySshSig(message, wrongNs, parseSshPublicKey(key.pub), SIGNATURE_NAMESPACE),
    ).toThrow(/namespace/);
  });

  it('refuse le hachage SHA-256 (seul SHA-512 est accepté)', () => {
    const sha256 = sign(key, message, SIGNATURE_NAMESPACE, ['-O', 'hashalg=sha256']);
    expect(() =>
      verifySshSig(message, sha256, parseSshPublicKey(key.pub), SIGNATURE_NAMESPACE),
    ).toThrow(/hachage/);
  });

  it('refuse armure absente, base64 invalide, données tronquées', () => {
    const pub = parseSshPublicKey(key.pub);
    expect(() => verifySshSig(message, 'pas une signature', pub, SIGNATURE_NAMESPACE)).toThrow(
      /armure/,
    );
    const truncated = signature.replace(/\n[^\n]+\n-----END/, '\n-----END');
    expect(() => verifySshSig(message, truncated, pub, SIGNATURE_NAMESPACE)).toThrow(SshSigError);
    expect(() =>
      verifySshSig(message, signature.replace('A', '*'), pub, SIGNATURE_NAMESPACE),
    ).toThrow(SshSigError);
  });

  it('lecture de clé publique : ed25519 seulement, type cohérent avec le blob', () => {
    expect(() => parseSshPublicKey('ssh-rsa AAAAB3NzaC1yc2E= x')).toThrow(/ssh-ed25519/);
    expect(() => parseSshPublicKey('ssh-ed25519 AAAAB3NzaC1yc2EAAAABIw==')).toThrow(SshSigError);
    expect(parseSshPublicKey(key.pub).raw).toHaveLength(32);
  });
});

describe('clé publique embarquée', () => {
  it('le fichier du dépôt contient la clé du client, une seule', () => {
    expect(embeddedKeyLine(read('../packaging/cle-mise-a-jour.pub'))).toBe(CLIENT_KEY);
  });

  it('fichier vide ou commentaires seuls → recherche désactivée ; deux clés → refus', () => {
    expect(embeddedKeyLine('')).toBeNull();
    expect(embeddedKeyLine('# commentaire\n\n')).toBeNull();
    expect(() => embeddedKeyLine(`${CLIENT_KEY}\n${CLIENT_KEY}\n`)).toThrow(/une seule/);
    expect(() => embeddedKeyLine('ssh-ed25519 ???')).toThrow(SshSigError);
  });
});

describe('paquet livré : clé embarquée, crochets de test des mises à jour absents', () => {
  it('construction normale', async () => {
    const result = await build({
      ...nodeBundleOptions({
        version: '0.0.0',
        testHooks: false,
        serverSha256: 'a'.repeat(64),
        updatePublicKey: CLIENT_KEY,
      }),
      entryPoints: [fileURLToPath(new URL('../src/main.ts', import.meta.url))],
      write: false,
      logLevel: 'silent',
    });
    const main = result.outputFiles[0]!.text;
    expect(main).toContain(CLIENT_KEY);
    expect(main).toContain('silverken71-oss/Gestion-Logiciel');
    expect(main).not.toMatch(/GS_DESKTOP_SMOKE_MAJ/);
    // Certificat de test accepté seulement dans les constructions de test.
    expect(main.match(/setCertificateVerifyProc/g)).toHaveLength(1);
    expect(main).toContain('https://api.github.com/repos/');
  }, 30_000);
});

describe('versions et étiquettes', () => {
  it('versions stables X.Y.Z seulement', () => {
    expect(parseVersion('0.3.0')).toEqual([0, 3, 0]);
    for (const bad of [
      '0.3',
      '01.2.3',
      '1.2.3-rc.1',
      '1.2.3 ',
      'v1.2.3',
      '1.2.3.4',
      '9999999999.0.0',
    ]) {
      expect(parseVersion(bad)).toBeNull();
    }
    expect(parseTag('v0.3.0')).toEqual({ tag: 'v0.3.0', version: '0.3.0' });
    expect(parseTag('V0.2.0')).toEqual({ tag: 'V0.2.0', version: '0.2.0' });
    expect(parseTag('0.3.0')).toBeNull();
    expect(parseTag('v0.3.0/../../x')).toBeNull();
  });

  it('candidates : strictement supérieures, sans brouillon ni préversion, de la plus haute', () => {
    const releases = [
      { tag_name: 'v0.2.0' },
      { tag_name: 'v0.3.0' },
      { tag_name: 'v0.10.0' },
      { tag_name: 'V0.4.0' },
      { tag_name: 'v0.4.0' }, // doublon de version
      { tag_name: 'v9.0.0', draft: true },
      { tag_name: 'v1.0.0-rc.1' },
      { tag_name: 42 },
      null,
      'v5.0.0',
    ];
    expect(candidateTags(releases, '0.3.0')).toEqual(['v0.10.0', 'V0.4.0']);
    expect(candidateTags(releases, '0.10.0')).toEqual([]);
    expect(candidateTags({ tag_name: 'v9.0.0' }, '0.3.0')).toEqual([]);
    const many = Array.from({ length: 20 }, (_, i) => ({ tag_name: `v1.${i}.0` }));
    expect(candidateTags(many, '0.3.0')).toHaveLength(MAX_CANDIDATES);
    expect(candidateTags(many, '0.3.0')[0]).toBe('v1.19.0');
  });
});

describe('plateformes et noms de fichiers', () => {
  it('nom attendu identique au générateur du workflow (test croisé)', () => {
    const names = expectedAssetNames('1.2.3');
    expect(Object.keys(names).sort()).toEqual([...PLATFORM_KEYS].sort());
    for (const key of PLATFORM_KEYS) expect(expectedAssetName('1.2.3', key)).toBe(names[key]);
    expect(names['linux-x64']).toBe('GestionStock-Application-1.2.3-linux-x86_64.AppImage');
  });

  it('plateformes prises en charge', () => {
    expect(platformKey('win32', 'x64')).toBe('win-x64');
    expect(platformKey('darwin', 'arm64')).toBe('mac-arm64');
    expect(platformKey('darwin', 'x64')).toBe('mac-x64');
    expect(platformKey('linux', 'x64')).toBe('linux-x64');
    expect(platformKey('win32', 'arm64')).toBeNull();
    expect(platformKey('freebsd', 'x64')).toBeNull();
  });
});

describe('adresses autorisées', () => {
  const origins = GITHUB_SOURCE.allowedOrigins;

  it('GitHub en HTTPS seulement, sans identifiants ni port ou hôte inattendus', () => {
    expect(isAllowedUrl(GITHUB_SOURCE.releasesUrl, origins)).toBe(true);
    expect(isAllowedUrl('https://objects.githubusercontent.com/x?y', origins)).toBe(true);
    expect(isAllowedUrl('https://release-assets.githubusercontent.com/x', origins)).toBe(true);
    for (const bad of [
      'http://github.com/x',
      'https://github.com:8443/x',
      'https://user:pw@github.com/x',
      'https://github.com.evil.example/x',
      'https://evil.example/github.com',
      'file:///etc/passwd',
      'pas une adresse',
    ]) {
      expect(isAllowedUrl(bad, origins)).toBe(false);
    }
  });

  it('adresse de fichier construite localement, noms validés', () => {
    expect(assetUrl(GITHUB_SOURCE, 'v0.3.0', 'mise-a-jour.json')).toBe(
      'https://github.com/silverken71-oss/Gestion-Logiciel/releases/download/v0.3.0/mise-a-jour.json',
    );
    expect(() => assetUrl(GITHUB_SOURCE, 'v0.3.0/../x', 'a')).toThrow();
    expect(() => assetUrl(GITHUB_SOURCE, 'v0.3.0', '../a')).toThrow();
  });
});

function manifestFor(
  version: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const names = expectedAssetNames(version);
  return {
    format: 1,
    application: APP_ID,
    version,
    date: '2026-12-18',
    notes: 'Nouveautés',
    fichiers: Object.fromEntries(
      Object.entries(names).map(([k, nom]) => [k, { nom, taille: 10, sha256: 'a'.repeat(64) }]),
    ),
    ...overrides,
  };
}

describe('manifeste', () => {
  it('accepte un manifeste conforme', () => {
    const m = parseManifest(manifestFor('0.4.0'));
    expect(m.version).toBe('0.4.0');
    expect(m.fichiers['win-x64']?.nom).toBe('GestionStock-Application-0.4.0-win-x64.exe');
  });

  it.each([
    ['format', { format: 2 }],
    ['application', { application: 'autre' }],
    ['version', { version: '0.4' }],
    ['date', { date: 'hier' }],
    ['notes', { notes: 3 }],
    ['plateforme inconnue', { fichiers: { 'win-arm64': {} } }],
    [
      'nom de fichier choisi par le réseau',
      { fichiers: { 'win-x64': { nom: '..\\..\\evil.exe', taille: 1, sha256: 'a'.repeat(64) } } },
    ],
    [
      'taille',
      {
        fichiers: {
          'win-x64': {
            nom: expectedAssetName('0.4.0', 'win-x64'),
            taille: -1,
            sha256: 'a'.repeat(64),
          },
        },
      },
    ],
    [
      'empreinte',
      {
        fichiers: {
          'win-x64': {
            nom: expectedAssetName('0.4.0', 'win-x64'),
            taille: 1,
            sha256: 'A'.repeat(64),
          },
        },
      },
    ],
  ])('refuse : %s', (_name, overrides) => {
    expect(() => parseManifest(manifestFor('0.4.0', overrides))).toThrow(/manifeste/);
  });

  it('notes : caractères de contrôle et de direction retirés, longueur bornée', () => {
    expect(cleanNotes('a\u0007b\r\nc\u202ed')).toBe('ab\ncd');
    expect(cleanNotes('x'.repeat(5000))).toHaveLength(1500);
  });
});

describe.skipIf(!HAS_SSH_KEYGEN)('recherche d’une mise à jour (faux GitHub)', () => {
  let key: TestKey;
  let other: TestKey;
  const source: UpdateSource = {
    releasesUrl: 'https://faux.example/releases',
    downloadBase: 'https://faux.example/download/',
    pageBase: 'https://faux.example/tag/',
    allowedOrigins: ['https://faux.example'],
  };

  beforeAll(() => {
    key = newKey();
    other = newKey();
  });

  type Assets = Record<string, { manifest?: string; sig?: string }>;
  function fakeFetch(tags: string[], assets: Assets, requested: string[] = []) {
    return (url: string): Promise<Uint8Array> => {
      requested.push(url);
      if (url === source.releasesUrl) {
        return Promise.resolve(Buffer.from(JSON.stringify(tags.map((t) => ({ tag_name: t })))));
      }
      const m = /download\/([^/]+)\/(.+)$/.exec(url);
      const entry = m ? assets[decodeURIComponent(m[1]!)] : undefined;
      const body = m?.[2] === 'mise-a-jour.json' ? entry?.manifest : entry?.sig;
      return body === undefined
        ? Promise.reject(new HttpStatusError(404))
        : Promise.resolve(Buffer.from(body));
    };
  }
  const signed = (version: string, k = key, overrides = {}): { manifest: string; sig: string } => {
    const manifest = JSON.stringify(manifestFor(version, overrides));
    return { manifest, sig: sign(k, manifest) };
  };
  const find = (tags: string[], assets: Assets, requested?: string[]) =>
    findUpdate({
      current: '0.3.0',
      platform: 'mac-arm64',
      publicKey: key.pub,
      source,
      fetchBytes: fakeFetch(tags, assets, requested),
    });

  it('choisit la plus haute version au manifeste valide et écarte les autres', async () => {
    const tampered = signed('0.9.0');
    const assets: Assets = {
      'v9.0.0': signed('0.2.0'), // retour en arrière déguisé : version du manifeste ≠ étiquette
      'v0.9.0': { manifest: tampered.manifest.replace('Nouveautés', 'Piégé'), sig: tampered.sig },
      'v0.8.0': signed('0.8.0', other), // autre clé (GitHub compromis sans la clé)
      'v0.4.0': signed('0.4.0'),
    };
    const result = await find(['v0.2.0', 'v0.4.0', 'v0.8.0', 'v0.9.0', 'v9.0.0'], assets);
    expect(result.update?.version).toBe('0.4.0');
    expect(result.update?.file.url).toBe(
      'https://faux.example/download/v0.4.0/GestionStock-Application-0.4.0-mac-arm64.zip',
    );
    expect(result.update?.pageUrl).toBe('https://faux.example/tag/v0.4.0');
    expect(result.rejected).toEqual([
      expect.stringMatching(/^v9\.0\.0 : version du manifeste \(0\.2\.0\)/),
      expect.stringMatching(/^v0\.9\.0 : signature refusée \(signature invalide\)/),
      expect.stringMatching(/^v0\.8\.0 : signature refusée \(signée par une autre clé\)/),
    ]);
  });

  it('ne propose jamais une version inférieure ou égale, même correctement signée', async () => {
    const requested: string[] = [];
    const result = await find(
      ['v0.3.0', 'v0.2.0'],
      { 'v0.3.0': signed('0.3.0'), 'v0.2.0': signed('0.2.0') },
      requested,
    );
    expect(result.update).toBeNull();
    expect(requested).toEqual([source.releasesUrl]); // aucun manifeste demandé
  });

  it('manifeste absent, signature absente ou plateforme absente → version écartée', async () => {
    const noMac = manifestFor('0.6.0');
    delete (noMac.fichiers as Record<string, unknown>)['mac-arm64'];
    const noMacText = JSON.stringify(noMac);
    const result = await find(['v0.7.0', 'v0.6.0', 'v0.5.0'], {
      'v0.6.0': { manifest: noMacText, sig: sign(key, noMacText) },
      'v0.5.0': { manifest: signed('0.5.0').manifest },
    });
    expect(result.update).toBeNull();
    expect(result.rejected).toEqual([
      'v0.7.0 : manifeste signé absent',
      'v0.6.0 : aucun fichier pour mac-arm64',
      'v0.5.0 : manifeste signé absent',
    ]);
  });

  it('erreur sur la liste des versions : propagée (message à l’utilisateur)', async () => {
    await expect(
      findUpdate({
        current: '0.3.0',
        platform: 'win-x64',
        publicKey: key.pub,
        source,
        fetchBytes: () => Promise.reject(new Error('réseau : hors ligne')),
      }),
    ).rejects.toThrow(/hors ligne/);
    await expect(
      findUpdate({
        current: '0.3.0',
        platform: 'win-x64',
        publicKey: key.pub,
        source,
        fetchBytes: () => Promise.resolve(Buffer.from('<html>')),
      }),
    ).rejects.toThrow(/illisible/);
  });

  it('verifyManifest : étiquette V majuscule acceptée', () => {
    const { manifest, sig } = signed('0.4.0');
    expect(
      verifyManifest(Buffer.from(manifest), sig, parseSshPublicKey(key.pub), 'V0.4.0').version,
    ).toBe('0.4.0');
  });
});

describe('générateur du manifeste (workflow Release)', () => {
  it('inscrit taille et SHA-256 de chaque installateur ; résultat accepté par l’application', async () => {
    const dir = join(root, 'artefacts');
    for (const [i, name] of Object.values(expectedAssetNames('0.4.0')).entries()) {
      const sub = join(dir, `sous-${i}`);
      mkdirSync(sub, { recursive: true });
      writeFileSync(join(sub, name), `contenu ${i}`);
    }
    writeFileSync(join(dir, 'GestionStock-Application-0.4.0-mac-arm64.dmg'), 'dmg');
    const manifest = await buildManifest({ version: '0.4.0', dir, notes: 'n', date: '2026-12-18' });
    const parsed = parseManifest(JSON.parse(JSON.stringify(manifest)));
    expect(parsed.fichiers['linux-x64']).toEqual({
      nom: 'GestionStock-Application-0.4.0-linux-x86_64.AppImage',
      taille: 'contenu 3'.length,
      sha256: createHash('sha256').update('contenu 3').digest('hex'),
    });
    await expect(
      buildManifest({ version: '0.5.0', dir, notes: '', date: '2026-12-18' }),
    ).rejects.toThrow(/0 fichier/);
  });

  it('notes : section de la version dans le CHANGELOG, sans titres', () => {
    const changelog =
      '# J\n\n## [0.4.0] — x\n\n### Ajouté\n\n- **Mises** à `jour`\n  suite\n\n## [0.3.0]\n- ancien\n';
    expect(releaseNotes(changelog, '0.4.0')).toBe('- Mises à jour suite');
    expect(releaseNotes(changelog, '9.9.9')).toBe('');
    const notes = releaseNotes(read('../../CHANGELOG.md'), '0.3.0');
    expect(notes).toMatch(/^- Mises à jour depuis l'application .* redémarre ; les données/);
    expect(notes.split('\n').every((l) => l.startsWith('- '))).toBe(true);
  });
});

describe('installation : chemins et arguments', () => {
  it('paquet macOS dérivé de l’exécutable', () => {
    expect(macBundleFromExe('/Applications/GestionStock.app/Contents/MacOS/GestionStock')).toBe(
      '/Applications/GestionStock.app',
    );
    expect(macBundleFromExe('/Users/a/Apps/Gestion du stock.app/Contents/MacOS/GestionStock')).toBe(
      '/Users/a/Apps/Gestion du stock.app',
    );
    expect(macBundleFromExe('/usr/bin/GestionStock')).toBeNull();
    expect(macBundleFromExe('relatif.app/Contents/MacOS/x')).toBeNull();
    expect(macBundleFromExe('/x/.app/Contents/MacOS/x')).toBeNull();
    expect(
      isTransientMacLocation('/private/var/folders/x/AppTranslocation/y/GestionStock.app'),
    ).toBe(true);
    expect(isTransientMacLocation('/Volumes/Gestion du stock 0.3.0/GestionStock.app')).toBe(true);
    expect(isTransientMacLocation('/Applications/GestionStock.app')).toBe(false);
  });

  it('CDHash lu dans la sortie de codesign', () => {
    const out = `Executable=/x\nIdentifier=${APP_ID}\nCDHash=${'ab'.repeat(20)}\nCDHash=zz\n`;
    expect(parseCdHash(out)).toBe('ab'.repeat(20));
    expect(parseCdHash('Identifier=x')).toBeNull();
  });

  it('AppImage : chemin absolu de fichier .AppImage seulement', () => {
    expect(appImageTarget('/home/a/GestionStock.AppImage')).toBe('/home/a/GestionStock.AppImage');
    expect(appImageTarget(undefined)).toBeNull();
    expect(appImageTarget('GestionStock.AppImage')).toBeNull();
    expect(appImageTarget('/home/a/x.sh')).toBeNull();
    expect(appImageTarget('/home/a/x\n.AppImage')).toBeNull();
  });

  it('Windows : installateur silencieux marqué mise à jour, relance ; --updated accepté au lancement', () => {
    expect(WINDOWS_INSTALLER_ARGS).toEqual(['--updated', '/S', '--force-run']);
    const policy = { platform: 'win32' as NodeJS.Platform, testHooks: false };
    expect(refusedArguments([UPDATED_ARG], policy)).toEqual([]);
    expect(refusedArguments(['--updated=1', '--force-run'], policy)).toEqual([
      '--updated=1',
      '--force-run',
    ]);
  });

  it('contrôle final du fichier : taille et empreinte', async () => {
    const file = join(root, 'installateur');
    writeFileSync(file, 'installateur');
    const sha = createHash('sha256').update('installateur').digest('hex');
    await expect(verifyFile(file, 12, sha)).resolves.toBeUndefined();
    await expect(verifyFile(file, 13, sha)).rejects.toThrow(/modifié/);
    await expect(verifyFile(file, 12, 'b'.repeat(64))).rejects.toThrow(/modifié/);
  });

  it('script macOS : chemins en arguments seulement (aucune interpolation)', () => {
    const vars = [...MAC_SWAP_SCRIPT.matchAll(/\$(\w+|\{[^}]+\}|\(\()/g)].map((m) => m[1]);
    expect(new Set(vars)).toEqual(
      new Set(['1', '2', '3', '4', '5', 'pid', 'i', '((', 'cible', 'ancien', 'nouveau', 'travail']),
    );
  });

  describe.skipIf(process.platform === 'win32')('script macOS exécuté (faux `open`)', () => {
    const setup = (name: string) => {
      const dir = join(root, name);
      const bin = join(dir, 'bin');
      mkdirSync(bin, { recursive: true });
      const opened = join(dir, 'ouvert');
      writeFileSync(join(bin, 'open'), `#!/bin/sh\necho "$1" >> "${opened}"\n`);
      chmodSync(join(bin, 'open'), 0o755);
      const target = join(dir, 'Applications', 'Gestion "stock" $(x).app');
      const staged = join(dir, 'Applications', '.nouveau.app');
      const backup = join(dir, 'Applications', '.ancien.app');
      const work = join(dir, 'travail');
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, 'v'), 'ancienne');
      mkdirSync(staged, { recursive: true });
      writeFileSync(join(staged, 'v'), 'nouvelle');
      mkdirSync(work);
      const script = join(work, 'echanger.sh');
      writeFileSync(script, MAC_SWAP_SCRIPT, { mode: 0o700 });
      const exited = spawnSync('true').pid; // processus déjà terminé
      const run = () =>
        spawnSync('/bin/sh', [script, String(exited), target, staged, backup, work], {
          env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
        });
      return { target, staged, backup, work, opened, run };
    };

    it('remplace le paquet, supprime l’ancien et le dossier de travail, relance', () => {
      const s = setup('echange-ok');
      expect(s.run().status).toBe(0);
      expect(readFileSync(join(s.target, 'v'), 'utf8')).toBe('nouvelle');
      expect(existsSync(s.backup)).toBe(false);
      expect(existsSync(s.staged)).toBe(false);
      expect(existsSync(s.work)).toBe(false);
      expect(readFileSync(s.opened, 'utf8').trim()).toBe(s.target);
    });

    it('nouveau paquet absent : l’ancien est restauré et relancé', () => {
      const s = setup('echange-echec');
      rmSync(s.staged, { recursive: true });
      s.run();
      expect(readFileSync(join(s.target, 'v'), 'utf8')).toBe('ancienne');
      expect(existsSync(s.backup)).toBe(false);
      expect(readFileSync(s.opened, 'utf8').trim()).toBe(s.target);
    });
  });
});

describe('réglages des mises à jour', () => {
  it('par défaut : recherche automatique activée, aucune version ignorée', () => {
    expect(parseUpdatePrefs(null)).toEqual(DEFAULT_UPDATE_PREFS);
    expect(DEFAULT_UPDATE_PREFS.automatique).toBe(true);
    expect(parseUpdatePrefs({ version: 1, automatique: false, versionIgnoree: '0.4.0' })).toEqual({
      version: 1,
      automatique: false,
      versionIgnoree: '0.4.0',
    });
    expect(parseUpdatePrefs({ version: 1, versionIgnoree: '../x' }).versionIgnoree).toBeNull();
    expect(parseUpdatePrefs({ version: 2, automatique: false })).toEqual(DEFAULT_UPDATE_PREFS);
  });
});

describe('workflow Release : manifeste signé', () => {
  const release = read('../../.github/workflows/release.yml');

  it('génère, signe et vérifie le manifeste avec la clé embarquée', () => {
    expect(release).toContain('desktop/scripts/manifeste-mise-a-jour.mjs');
    expect(release).toMatch(/ssh-keygen -Y sign -f "\$keyfile" -n gestion-stock-mise-a-jour/);
    expect(release).toMatch(
      /ssh-keygen -Y verify -f "\$allowed" -I [\w-]+ -n gestion-stock-mise-a-jour/,
    );
    expect(release).toContain('desktop/packaging/cle-mise-a-jour.pub');
    expect(release).toContain('secrets.GS_UPDATE_SIGNING_KEY');
    // La clé privée n'est jamais écrite ailleurs qu'un fichier temporaire 0600 supprimé ensuite.
    expect(release).toMatch(/umask 077/);
    expect(release).toMatch(/trap 'rm -f "\$keyfile"/);
  });

  it('le manifeste est joint APRÈS les installateurs', () => {
    const installers = release.indexOf('gh release upload "${VERSION}"');
    const manifest = release.indexOf('mise-a-jour.json.sig', installers);
    expect(installers).toBeGreaterThan(0);
    expect(manifest).toBeGreaterThan(installers);
  });
});
