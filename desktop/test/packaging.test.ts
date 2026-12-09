import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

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

  it('Windows par utilisateur, données conservées ; macOS signé ad hoc', () => {
    expect(builder.nsis).toMatchObject({ perMachine: false, deleteAppDataOnUninstall: false });
    expect(builder.mac).toMatchObject({ identity: '-', hardenedRuntime: false });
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
});
