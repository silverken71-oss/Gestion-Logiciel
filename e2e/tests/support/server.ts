/**
 * Serveur réel pour les tests E2E : lancé depuis les sources (`server/src/main.ts`), données
 * temporaires, HTTP sur la boucle locale (contexte sécurisé) et HTTPS sur des ports libres.
 * Prérequis : `npm run build` (web/dist).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = fileURLToPath(new URL('../../../server', import.meta.url));

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

export interface RunningServer {
  child: ChildProcess;
  url: string;
  token: string;
  dataDir: string;
}

export async function startServer(): Promise<RunningServer> {
  const port = await freePort();
  const httpsPort = await freePort();
  const dataDir = mkdtempSync(join(tmpdir(), 'gs-e2e-'));
  const child = spawn(
    process.execPath,
    ['--experimental-transform-types', '--import', './scripts/register-ts.js', 'src/main.ts'],
    {
      cwd: SERVER_DIR,
      env: {
        ...process.env,
        GS_DATA_DIR: dataDir,
        GS_PORT: String(port),
        GS_HTTPS_PORT: String(httpsPort),
      },
    },
  );
  let out = '';
  const token = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Serveur non démarré :\n${out}`)), 30_000);
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const m = /Jeton d’installation : (\S+)/.exec(out);
      if (m?.[1]) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => (out += chunk.toString()));
    child.once('exit', () => reject(new Error(`Serveur arrêté :\n${out}`)));
  });
  return { child, url: `http://127.0.0.1:${port}`, token, dataDir };
}

export function stopServer(s: RunningServer): Promise<void> {
  return new Promise((resolve) => {
    if (s.child.exitCode !== null) return resolve();
    s.child.once('exit', () => resolve());
    s.child.kill('SIGTERM');
    setTimeout(() => {
      s.child.kill('SIGKILL');
    }, 10_000).unref();
  });
}
