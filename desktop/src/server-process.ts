/**
 * Serveur du poste principal en processus enfant : démarrage, journal, attente de disponibilité,
 * redémarrage limité après un arrêt inattendu, arrêt propre (SIGTERM puis forcé après 8 s).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { localHealthy } from './net-client.js';
import { readServerLine, type ServerCommand, type ServerInfo } from './server-command.js';

const MAX_LOG_BYTES = 5 * 1024 * 1024;
const START_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 8_000;
const MAX_RESTARTS = 3;

export interface ServerProcessOptions {
  command: ServerCommand;
  args: string[];
  httpPort: number;
  logFile: string;
  /** Appelé si le serveur s'arrête de lui-même et ne peut plus être relancé. */
  onFatal: (message: string) => void;
}

export class ServerProcess {
  private child: ChildProcess | null = null;
  private stopping = false;
  private restarts = 0;
  private lastLines: string[] = [];
  info: ServerInfo = { urls: [], caFingerprint: null };

  constructor(private readonly options: ServerProcessOptions) {
    mkdirSync(dirname(options.logFile), { recursive: true });
  }

  private log(line: string): void {
    try {
      const size = statSync(this.options.logFile, { throwIfNoEntry: false })?.size ?? 0;
      if (size > MAX_LOG_BYTES) {
        renameSync(this.options.logFile, `${this.options.logFile}.1`);
      }
      appendFileSync(this.options.logFile, `${new Date().toISOString()} ${line}\n`);
    } catch {
      /* journal indisponible : sans effet sur le service */
    }
  }

  private spawnChild(): ChildProcess {
    const { command, args } = this.options;
    const child = spawn(command.command, [...command.args, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, NODE_OPTIONS: undefined },
    });
    for (const stream of [child.stdout, child.stderr]) {
      if (!stream) continue;
      createInterface({ input: stream }).on('line', (line) => {
        this.info = readServerLine(this.info, line);
        this.lastLines = [...this.lastLines.slice(-19), line];
        this.log(line);
      });
    }
    child.on('exit', (code, signal) => {
      this.log(`Serveur arrêté (code ${code ?? '-'}, signal ${signal ?? '-'})`);
      if (this.child === child) this.child = null;
      if (this.stopping) return;
      if (this.restarts < MAX_RESTARTS) {
        this.restarts += 1;
        this.log(`Redémarrage automatique (${this.restarts}/${MAX_RESTARTS})`);
        setTimeout(() => {
          if (!this.stopping) this.child = this.spawnChild();
        }, 1000 * this.restarts);
      } else {
        this.options.onFatal(this.lastLines.slice(-5).join('\n'));
      }
    });
    child.on('error', (err) => this.log(`Lancement impossible : ${err.message}`));
    return child;
  }

  /** Démarre le serveur et attend qu'il réponde sur la boucle locale. */
  async start(): Promise<void> {
    this.stopping = false;
    this.log(`Démarrage : ${this.options.command.command}`);
    const child = this.spawnChild();
    this.child = child;
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(this.lastLines.slice(-5).join('\n') || 'le serveur s’est arrêté');
      }
      if (await localHealthy(this.options.httpPort)) return;
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error('le serveur n’a pas répondu dans le délai prévu (60 s)');
  }

  async stop(): Promise<void> {
    this.stopping = true;
    const child = this.child;
    if (!child || child.exitCode !== null) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, STOP_TIMEOUT_MS);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.kill('SIGTERM');
    });
    this.child = null;
  }
}
