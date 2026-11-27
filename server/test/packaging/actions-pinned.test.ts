import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const WORKFLOWS = fileURLToPath(new URL('../../../.github/workflows', import.meta.url));

/** RT2-02 : toute action tierce est épinglée par empreinte de commit (40 caractères hex). */
describe('workflows GitHub : actions épinglées', () => {
  it('aucune référence `uses:` par tag ou branche mutable', () => {
    const unpinned: string[] = [];
    for (const file of readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))) {
      const lines = readFileSync(join(WORKFLOWS, file), 'utf8').split('\n');
      lines.forEach((line, i) => {
        const m = /^\s*-?\s*uses:\s*(\S+)/.exec(line);
        if (!m?.[1] || m[1].startsWith('./')) return;
        if (!/@[0-9a-f]{40}$/.test(m[1])) unpinned.push(`${file}:${i + 1} ${m[1]}`);
      });
    }
    expect(unpinned).toEqual([]);
  });
});
