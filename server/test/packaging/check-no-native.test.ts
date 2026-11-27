import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error script .mjs sans déclaration de types
import { checkNoNative } from '../../../scripts/check-no-native.mjs';

let root: string;
afterEach(() => rmSync(root, { recursive: true, force: true }));

function project(
  packages: Record<string, { dev?: boolean; hasInstallScript?: boolean }>,
  files: Record<string, string>,
): string {
  root = mkdtempSync(join(tmpdir(), 'gs-native-'));
  writeFileSync(
    join(root, 'package-lock.json'),
    JSON.stringify({ packages: { '': {}, ...packages } }),
  );
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

type Result = { checked: number; problems: string[] };
const check = checkNoNative as (root: string) => Result;

describe('check-no-native', () => {
  it('accepte du JavaScript pur', () => {
    const r = check(
      project({ 'node_modules/pur': {} }, { 'node_modules/pur/package.json': '{"name":"pur"}' }),
    );
    expect(r).toEqual({ checked: 1, problems: [] });
  });

  it('refuse binding.gyp, *.node et scripts d’installation en production', () => {
    const r = check(
      project(
        {
          'node_modules/a': {},
          'node_modules/b': {},
          'node_modules/c': { hasInstallScript: true },
        },
        {
          'node_modules/a/package.json': '{"scripts":{"install":"node-gyp rebuild"}}',
          'node_modules/a/binding.gyp': '{}',
          'node_modules/b/package.json': '{}',
          'node_modules/b/build/addon.node': '',
          'node_modules/c/package.json': '{}',
        },
      ),
    );
    expect(r.problems.join('\n')).toMatch(/node_modules\/a : scripts\.install/);
    expect(r.problems.join('\n')).toMatch(/binding\.gyp/);
    expect(r.problems.join('\n')).toMatch(/addon\.node/);
    expect(r.problems.join('\n')).toMatch(/node_modules\/c : script d'installation/);
  });

  it('ignore les outils de développement (esbuild, vite…)', () => {
    const r = check(
      project(
        { 'node_modules/esbuild': { dev: true, hasInstallScript: true } },
        { 'node_modules/esbuild/package.json': '{"scripts":{"postinstall":"x"}}' },
      ),
    );
    expect(r).toEqual({ checked: 0, problems: [] });
  });

  it('le dépôt réel est conforme', () => {
    expect(check(join(__dirname, '..', '..', '..')).problems).toEqual([]);
  });
});
