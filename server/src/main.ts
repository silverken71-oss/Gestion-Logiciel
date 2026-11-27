/**
 * Point d'entrée du serveur (§1) : `gestion-stock [start]` (défaut), `print-setup-token`,
 * `reset-admin <identifiant>` (délégués à `cli.ts`), `version`.
 *
 * `startServer()` assemble les lots : config → keystore → base → migrations (sauvegarde préalable,
 * ENF-34) → `buildApp` (jeton d'installation, URL de base) → branchements WP7 (clés de sauvegarde,
 * vérification de mot de passe), planificateur (alertes, e-mail, sauvegarde auto, ménage) → écoute.
 * Les tests d'intégration l'appellent directement ; `main()` ajoute les signaux et la console.
 *
 * TODO(WP10) : HTTPS (CA locale + certificat serveur, port 8443), redirection HTTP → HTTPS sur 8080,
 * page de téléchargement de la CA, fournisseur d'empreinte CA
 * (`setSystemInfoProvider`) et job `cert-check`. Tant que ce lot n'est pas livré, le serveur parle
 * HTTP clair : ne l'exposer que sur 127.0.0.1 (défaut) ou un LAN de confiance (`--lan`).
 */
import { mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance, FastifyServerOptions } from 'fastify';
import { buildApp } from './app.js';
import { DB_FILE, runCli } from './cli.js';
import { ConfigError, parseConfig, type ServerConfig } from './config.js';
import { loadOrCreateKeystore } from './crypto/keystore.js';
import { openDatabase } from './db/connection.js';
import { loadMigrations, migrate } from './db/migrate.js';
import { createReader } from './db/tx.js';
import { isPrivateAddress, publicInterfaceAddresses } from './http/ip-guard.js';
import { getAuthRuntime, type AuthOptions } from './http/security.js';
import { startAlertJobs, type JobDef, type Scheduler } from './jobs/index.js';
import { runAutoBackup } from './jobs/auto-backup.js';
import { preMigrationBackupHook } from './modules/backup/migration-hook.js';
import { prepareRecoveryMaterial, storeRecoveryMaterial } from './modules/backup/keys.js';
import { cleanupStaging } from './modules/backup/restore.js';
import { backupServiceFor } from './modules/backup/service.js';
import { setBackupKeyInitializer } from './modules/setup/service.js';
import { createFileSetupTokenStore } from './modules/setup/setup-token.js';
import { setSystemInfoProvider } from './modules/system/service.js';
import { appVersion } from './modules/system/version.js';
import { countUsers } from './modules/users/repo.js';
import { systemClock, type Clock } from './types.js';

const HOUSEKEEPING_JOB = 'housekeeping' as const;
const HOUR_KEY_LENGTH = 'YYYY-MM-DDTHH'.length;

export interface StartOptions {
  config: ServerConfig;
  /** Sortie console (défaut : sortie standard). */
  log?: (line: string) => void;
  /** Surcharges (tests) : horloge, journal technique, options d'authentification. */
  clock?: Clock;
  logger?: FastifyServerOptions['logger'];
  auth?: AuthOptions;
  /** Adresses publiques détectées (défaut : interfaces de la machine). */
  publicAddresses?: () => string[];
  /** Dossier de la SPA compilée (défaut : web/dist du dépôt). */
  webDir?: string;
  /** Intervalle du planificateur (tests). */
  schedulerIntervalMs?: number;
}

export interface RunningServer {
  app: FastifyInstance;
  /** URL d'écoute effective (port réel si 0 demandé). */
  url: string;
  dataDir: string;
  /** Jeton d'installation tant qu'aucun compte n'existe, sinon `null`. */
  setupToken: string | null;
  scheduler: Scheduler;
  stop(): Promise<void>;
}

/** web/dist à côté de server/ (même profondeur depuis src/ ou dist/). */
function defaultWebDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'dist');
}

/** URLs HTTP affichées / citées dans les e-mails. */
function lanUrls(config: ServerConfig, port: number): string[] {
  if (!config.lan) return [`http://127.0.0.1:${port}`];
  const urls: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal && isPrivateAddress(a.address)) {
        urls.push(`http://${a.address}:${port}`);
      }
    }
  }
  return urls.sort();
}

/** Sauvegarde automatique : le planificateur l'appelle à chaque tick, elle gère son propre état. */
function autoBackupJobDef(app: FastifyInstance): JobDef {
  return {
    name: 'auto-backup',
    schedule: { kind: 'tick' },
    run() {
      const result = runAutoBackup(app.deps);
      if (result.status === 'ECHEC') throw new Error('Échec de la sauvegarde automatique');
      return result.status === 'IGNORE' ? 'IGNORE' : 'OK';
    },
  };
}

/** Ménage horaire : sessions expirées et zones de transit de restauration périmées. */
function housekeepingJobDef(app: FastifyInstance): JobDef {
  const sessions = getAuthRuntime(app).sessions;
  let lastHour = '';
  return {
    name: HOUSEKEEPING_JOB,
    schedule: { kind: 'tick' },
    run(now) {
      const hour = now.toISOString().slice(0, HOUR_KEY_LENGTH);
      if (hour === lastHour) return 'IGNORE';
      lastHour = hour;
      app.deps.withTx((tx) => void sessions.purgeExpired(tx));
      cleanupStaging(app.deps.dataDir, now);
      return 'OK';
    },
  };
}

export async function startServer(options: StartOptions): Promise<RunningServer> {
  const { config } = options;
  const log = options.log ?? ((line: string) => void process.stdout.write(`${line}\n`));
  const clock = options.clock ?? systemClock;
  const { dataDir } = config;

  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const { keystore } = loadOrCreateKeystore(dataDir);
  const db = openDatabase({ path: join(dataDir, DB_FILE) });

  try {
    // Sauvegarde chiffrée AVANT toute migration d'une base existante (échec = arrêt).
    migrate(db, loadMigrations(), {
      now: () => clock.now(),
      beforeApply: preMigrationBackupHook({
        db,
        keystore,
        dataDir,
        clock,
        onSkip: (reason) => log(`Sauvegarde avant migration ignorée (${reason}).`),
        onBackup: (name) => log(`Sauvegarde avant migration : ${name}`),
      }),
    });

    const tokenStore = createFileSetupTokenStore(dataDir);
    const needsSetup = countUsers(createReader(db)) === 0;
    const setupToken = needsSetup ? tokenStore.ensure() : null;
    if (!needsSetup) tokenStore.consume(); // reliquat d'une installation déjà faite

    const app = await buildApp({
      db,
      keystore,
      dataDir,
      clock,
      channel: 'local',
      staticDir: options.webDir ?? defaultWebDir(),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
      ...(config.port > 0 ? { baseUrl: lanUrls(config, config.port)[0] ?? undefined } : {}),
      auth: {
        ...options.auth,
        allowPublic: config.allowPublic,
        setupTokenStore: tokenStore,
      },
    });

    // WP7 ↔ WP1 : clés de sauvegarde générées à l'installation, mot de passe vérifié par le hacheur.
    setBackupKeyInitializer(app, async () => {
      const material = await prepareRecoveryMaterial();
      return {
        recoveryCode: material.recoveryCode,
        apply: (tx, userId, now) => storeRecoveryMaterial(tx, keystore, material, now, userId),
      };
    });
    const { hasher } = getAuthRuntime(app);
    backupServiceFor(app.deps, {
      verifyPassword: async (hash, password) => (await hasher.verify(password, hash)).ok,
    });

    const exposed = (options.publicAddresses ?? publicInterfaceAddresses)();
    const exposureWarning = exposed.length > 0 || config.allowPublic;
    if (exposureWarning) {
      app.deps.withTx((tx) =>
        app.deps.audit.record(tx, null, {
          action: 'PUBLIC_EXPOSURE_WARNING',
          entityType: 'system',
          data: { addresses: exposed.slice(0, 10), allowPublic: config.allowPublic },
        }),
      );
      log(
        `ATTENTION : adresse(s) publique(s) détectée(s) (${exposed.join(', ') || 'option --allow-public'}). ` +
          'Ne rendez pas ce serveur accessible depuis Internet.',
      );
    }

    await app.listen({ host: config.host, port: config.port });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : config.port;
    const urls = lanUrls(config, port);
    setSystemInfoProvider(app.deps, {
      lanUrls: () => urls,
      publicExposureWarning: () => exposureWarning,
    });

    const scheduler = startAlertJobs(
      app.deps,
      [autoBackupJobDef(app), housekeepingJobDef(app)],
      (job, error) => app.log.error({ job, err: error }, 'Échec du job planifié'),
    );

    let stopping: Promise<void> | null = null;
    const stop = (): Promise<void> =>
      (stopping ??= (async () => {
        scheduler.stop();
        try {
          await app.close();
        } finally {
          db.close();
        }
      })());

    log(`Gestion des stocks ${appVersion()} — données : ${dataDir}`);
    for (const u of urls) log(`Adresse : ${u}`);
    if (setupToken) {
      log('Première installation : ouvrez l’adresse ci-dessus et saisissez ce jeton si demandé.');
      log(`Jeton d’installation : ${setupToken}`);
      log('(à nouveau : gestion-stock print-setup-token)');
    }
    return { app, url: `http://127.0.0.1:${port}`, dataDir, setupToken, scheduler, stop };
  } catch (err) {
    db.close();
    throw err;
  }
}

export async function main(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  let config: ServerConfig;
  try {
    config = parseConfig(argv, env);
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    process.stderr.write(`${err.message}\n`);
    return 2;
  }
  switch (config.command) {
    case 'print-setup-token':
    case 'reset-admin':
      return runCli([config.command, ...config.positional, '--data-dir', config.dataDir], process);
    case 'version':
      process.stdout.write(`${appVersion()}\n`);
      return 0;
    case 'start':
      break;
    default:
      process.stderr.write(`Commande inconnue : ${config.command}\n`);
      return 2;
  }

  let server: RunningServer;
  try {
    server = await startServer({ config });
  } catch (err) {
    process.stderr.write(
      `Démarrage impossible : ${err instanceof Error ? err.message : String(err)}\n`,
    );
    return 1;
  }
  return new Promise<number>((resolve) => {
    const shutdown = (signal: string): void => {
      process.stdout.write(`${signal} reçu : arrêt en cours…\n`);
      server.stop().then(
        () => resolve(0),
        (err: unknown) => {
          process.stderr.write(
            `Arrêt incomplet : ${err instanceof Error ? err.message : String(err)}\n`,
          );
          resolve(1);
        },
      );
    };
    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
  });
}

/* c8 ignore next 4 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
