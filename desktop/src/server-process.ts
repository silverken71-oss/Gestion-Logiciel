/**
 * Serveur du poste principal en processus enfant : contrôle d'intégrité et des ports, démarrage,
 * journal, attente de disponibilité AUTHENTIFIÉE (RT3-01), redémarrage limité après un arrêt
 * inattendu, arrêt propre par l'entrée standard (RT3-10) puis forcé après 8 s.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { LOCAL_HOST } from './config.js';
import { busyPorts, readLocalCa, verifyExecutable } from './local-trust.js';
import { checkHttps } from './net-client.js';
import { readServerLine, type ServerCommand, type ServerInfo } from './server-command.js';

const MAX_LOG_BYTES = 5 * 1024 * 1024;
const START_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 8_000;
const MAX_RESTARTS = 3;

export interface ServerProcessOptions {
  command: ServerCommand;
  args: string[];
  httpPort: number;
  httpsPort: number;
  /** Dossier de données du serveur (CA locale dans `tls/ca.crt`). */
  dataDir: string;
  /** SHA-256 attendu de l'exécutable (`null` : serveur TypeScript de développement). */
  expectedSha256: string | null;
  logFile: string;
  /** Appelé si le serveur s'arrête de lui-même et ne peut plus être relancé. */
  onFatal: (message: string) => void;
}

export class ServerProcess {
  private child: ChildProcess | null = null;
  private stopping = false;
  private restarts = 0;
  private lastLines: string[] = [];
  /** Jeton du canal d'arrêt, transmis par l'environnement (jamais la ligne de commande). */
  private readonly controlToken = randomBytes(32).toString('hex');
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

  /** RT3-07 : intégrité de l'exécutable avant CHAQUE lancement (aussi après un arrêt). */
  private async checkIntegrity(): Promise<void> {
    if (this.options.expectedSha256 === null) return;
    const problem = await verifyExecutable(
      this.options.command.command,
      this.options.expectedSha256,
    );
    if (problem) throw new Error(`Contrôle d’intégrité : ${problem}. Réinstallez l’application.`);
  }

  private spawnChild(): ChildProcess {
    const { command, args } = this.options;
    const child = spawn(command.command, [...command.args, ...args, '--stdin-control'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: undefined,
        NODE_OPTIONS: undefined,
        GS_CONTROL_TOKEN: this.controlToken,
      },
    });
    child.stdin?.on('error', () => {
      /* tube fermé par un enfant déjà arrêté */
    });
    for (const stream of [child.stdout, child.stderr]) {
      if (!stream) continue;
      createInterface({ input: stream }).on('line', (line) => {
        // Seule la sortie de NOTRE enfant renseigne l'empreinte attendue de la CA.
        if (this.child === child) this.info = readServerLine(this.info, line);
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
        setTimeout(() => void this.restart(), 1000 * this.restarts);
      } else {
        this.options.onFatal(this.lastLines.slice(-5).join('\n'));
      }
    });
    child.on('error', (err) => this.log(`Lancement impossible : ${err.message}`));
    return child;
  }

  private async restart(): Promise<void> {
    if (this.stopping) return;
    try {
      await this.checkIntegrity();
    } catch (err) {
      this.stopping = true;
      this.options.onFatal(err instanceof Error ? err.message : String(err));
      return;
    }
    if (!this.stopping) this.child = this.spawnChild();
  }

  /**
   * Démarre le serveur et attend qu'il soit joignable en HTTPS sur `127.0.0.1` avec SA CA.
   * Renvoie le PEM de la CA locale à épingler pour la fenêtre.
   */
  async start(): Promise<{ caPem: string }> {
    this.stopping = false;
    this.log(`Démarrage : ${this.options.command.command}`);
    await this.checkIntegrity();
    const busy = await busyPorts([this.options.httpPort, this.options.httpsPort]);
    if (busy.length > 0) {
      throw new Error(
        `Un autre programme utilise déjà le port du stock (${busy.join(', ')}). ` +
          'L’application refuse de l’afficher : fermez ce programme ou redémarrez l’ordinateur.',
      );
    }
    this.info = { urls: [], caFingerprint: null };
    const child = this.spawnChild();
    this.child = child;
    const address = { host: LOCAL_HOST, httpsPort: this.options.httpsPort, caPort: 0 };
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null || this.child !== child) {
        throw new Error(this.lastLines.slice(-5).join('\n') || 'le serveur s’est arrêté');
      }
      const announced = this.info.caFingerprint;
      if (announced) {
        const ca = readLocalCa(this.options.dataDir, announced);
        if (!ca.ok) throw new Error(ca.error);
        if ((await checkHttps(address, ca.pem)) && child.exitCode === null) {
          return { caPem: ca.pem };
        }
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error('le serveur n’a pas répondu dans le délai prévu (60 s)');
  }

  /** Arrêt propre : demande authentifiée sur l'entrée standard, puis arrêt forcé après 8 s. */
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
      if (child.stdin?.writable) {
        child.stdin.end(`arret ${this.controlToken}\n`);
      } else {
        child.kill('SIGTERM');
      }
    });
    this.child = null;
  }
}
