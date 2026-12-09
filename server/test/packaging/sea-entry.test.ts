/**
 * Régression 0.1.1 (macOS) : dans l'exécutable SEA, `import.meta.url` et `process.argv[1]` désignent
 * tous deux le binaire ; les gardes « exécuté directement » de main.ts et cli.ts se déclenchaient en
 * plus de sea-entry.ts (sortie dupliquée, message d'usage parasite, double démarrage du serveur).
 * On reproduit la situation en empaquetant avec `import.meta.url` = URL du paquet lui-même.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error module .mjs sans déclarations de types
import { bundleOptions } from '../../../packaging/sea/bundle.mjs';

const dir = mkdtempSync(join(tmpdir(), 'gs-sea-entry-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('point d’entrée de l’exécutable unique', () => {
  it('exécute la commande une seule fois, sans message d’usage parasite', async () => {
    const outfile = join(dir, 'gestion-stock.cjs');

    await build(
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call
      bundleOptions({ version: '9.9.9', outfile, importMetaUrl: pathToFileURL(outfile).href }),
    );
    const out = execFileSync(process.execPath, [outfile, 'version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(out.trim().split('\n')).toEqual(['9.9.9']);
    expect(out).not.toContain('Usage');
  }, 60_000);
});
