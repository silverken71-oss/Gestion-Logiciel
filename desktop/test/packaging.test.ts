import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOGIN_ITEM_NAME } from '../src/autostart.js';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const json = (path: string): Record<string, unknown> => JSON.parse(read(path)) as never;

describe('empaquetage de l’application de bureau', () => {
  const builder = json('../electron-builder.json') as {
    electronFuses: Record<string, boolean>;
    asar: boolean;
    files: string[];
    nsis: Record<string, unknown>;
    mac: Record<string, unknown>;
  };

  it('même version que le serveur', () => {
    expect(json('../package.json').version).toBe(json('../../server/package.json').version);
  });

  it('fusibles Electron de la checklist de sécurité', () => {
    expect(builder.electronFuses).toMatchObject({
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      grantFileProtocolExtraPrivileges: false,
    });
    expect(builder.asar).toBe(true);
    expect(builder.files).toEqual(['dist/**/*', 'package.json']);
  });

  it('Windows par utilisateur, données conservées ; désinstalleur retirant l’entrée Run (RT3-12)', () => {
    expect(builder.nsis).toMatchObject({
      perMachine: false,
      deleteAppDataOnUninstall: false,
      include: 'packaging/installer.nsh',
    });
    const nsh = read('../packaging/installer.nsh');
    expect(nsh).toMatch(/!macro customUnInstall/);
    expect(nsh).toContain(`"${LOGIN_ITEM_NAME}"`);
    expect(nsh).toMatch(/DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run"/);
    expect(read('../src/autostart.ts')).toMatch(/name: LOGIN_ITEM_NAME/);
  });

  it('macOS : runtime renforcé, droits minimaux compatibles avec la signature ad hoc (RT3-06)', () => {
    expect(builder.mac).toMatchObject({
      identity: '-',
      hardenedRuntime: true,
      entitlements: 'packaging/entitlements.mac.plist',
      entitlementsInherit: 'packaging/entitlements.inherit.mac.plist',
    });
    const keys = (file: string): string[] =>
      [...read(file).matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]!).sort();
    expect(keys('../packaging/entitlements.mac.plist')).toEqual([
      'com.apple.security.cs.allow-jit',
      'com.apple.security.cs.allow-unsigned-executable-memory',
      'com.apple.security.cs.disable-library-validation',
      'com.apple.security.device.camera',
    ]);
    expect(keys('../packaging/entitlements.inherit.mac.plist')).toEqual([
      'com.apple.security.cs.allow-jit',
      'com.apple.security.cs.allow-unsigned-executable-memory',
      'com.apple.security.cs.disable-library-validation',
    ]);
  });

  it('aucune dépendance de production dans l’application', () => {
    expect(json('../package.json').dependencies).toBeUndefined();
  });

  it('les pages n’ont ni intégration Node ni isolation désactivée', () => {
    for (const file of ['../src/main.ts', '../src/assistant.ts']) {
      const src = read(file);
      expect(src).not.toMatch(/nodeIntegration:\s*true|contextIsolation:\s*false|sandbox:\s*false/);
      expect(src).not.toMatch(/webSecurity:\s*false|allowRunningInsecureContent:\s*true/);
      expect(src).not.toMatch(/ignore-certificate-errors|certificate-error/);
    }
  });

  it('le workflow Release construit les installateurs de l’application', () => {
    const release = read('../../.github/workflows/release.yml');
    expect(release).toMatch(/npm run dist -w desktop/);
    for (const ext of ['exe', 'dmg', 'zip', 'AppImage']) {
      expect(release).toContain(`GestionStock-Application-*.${ext}`);
    }
  });

  it('paquets livrés sans crochets de test, vérifiés sur chaque plateforme (RT3-04/05/06)', () => {
    const pkg = json('../package.json') as { scripts: Record<string, string> };
    expect(pkg.scripts.dist).not.toMatch(/--test-hooks/);
    expect(pkg.scripts.dist).toMatch(/--require-server/);
    expect(pkg.scripts['dist:test']).toMatch(/--test-hooks/);
    const release = read('../../.github/workflows/release.yml');
    expect(release).toMatch(/smoke\.mjs --production/);
    expect(release).toMatch(/smoke\.mjs --mise-a-jour/);
    // La construction de test est supprimée avant la construction des paquets livrés.
    expect(release.indexOf('dist:test')).toBeLessThan(release.indexOf('rm -rf desktop/release'));
    expect(release.indexOf('rm -rf desktop/release')).toBeLessThan(
      release.indexOf('npm run dist -w desktop'),
    );
    const ci = read('../../.github/workflows/ci.yml');
    expect(ci).toMatch(/npm audit --audit-level=high\n/);
    for (const mode of ['--imposteur', '--serveur-altere', '--production', '--mise-a-jour']) {
      expect(ci).toContain(`smoke.mjs ${mode}`);
    }
  });
});
