import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.js';
import { watchControlChannel, type ControlEvent } from '../src/control-channel.js';

const TOKEN = 'x'.repeat(40);

function watch(): { input: PassThrough; events: ControlEvent[] } {
  const input = new PassThrough();
  const events: ControlEvent[] = [];
  watchControlChannel(input, TOKEN, (e) => events.push(e));
  return { input, events };
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

describe('canal d’arrêt sur l’entrée standard (RT3-10)', () => {
  it('option --stdin-control', () => {
    expect(parseConfig(['start', '--stdin-control'], {}).stdinControl).toBe(true);
    expect(parseConfig(['start'], {}).stdinControl).toBe(false);
  });

  it('arrêt sur « arret <jeton> », une seule fois', async () => {
    const { input, events } = watch();
    input.write(`arret ${TOKEN}\r\n`);
    input.end();
    await tick();
    expect(events).toEqual(['arret']);
  });

  it('ignore un mauvais jeton ou une autre commande ; fermeture = arrêt', async () => {
    const { input, events } = watch();
    input.write(`arret ${'y'.repeat(40)}\n`);
    input.write('arret\n');
    input.write(`stop ${TOKEN}\n`);
    await tick();
    expect(events).toEqual([]);
    input.end();
    await tick();
    expect(events).toEqual(['fermeture']);
  });

  it('refuse un jeton trop court', () => {
    expect(() => watchControlChannel(new PassThrough(), 'court', () => {})).toThrow();
  });

  it('serveur réel : arrêt propre (code 0) sur demande authentifiée', async () => {
    const root = fileURLToPath(new URL('../..', import.meta.url));
    const dir = mkdtempSync(join(tmpdir(), 'gs-ctrl-'));
    const token = randomBytes(32).toString('hex');
    const child = spawn(
      process.execPath,
      [
        '--experimental-transform-types',
        '--disable-warning=ExperimentalWarning',
        '--import',
        pathToFileURL(join(root, 'server', 'scripts', 'register-ts.js')).href,
        join(root, 'server', 'src', 'main.ts'),
        'start',
        '--data-dir',
        dir,
        '--port',
        '0',
        '--stdin-control',
      ],
      { env: { ...process.env, GS_CONTROL_TOKEN: token }, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let out = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (out += c.toString()));
    try {
      for (let i = 0; i < 1500 && !out.includes('Jeton d’installation'); i++) await tick();
      expect(out).toContain('Sur ce PC');
      expect(out).toMatch(/Code de vérification des postes : [0-9A-Z]{4}(-[0-9A-Z]{4}){3}/);
      child.stdin.write(`arret ${token}\n`);
      const code = await new Promise<number | null>((r) => {
        child.on('exit', (c) => r(c));
        setTimeout(() => r(-1), 20_000);
      });
      expect(out).toContain('Arrêt demandé reçu');
      expect(code).toBe(0);
    } finally {
      child.kill('SIGKILL');
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
