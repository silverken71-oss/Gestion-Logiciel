/**
 * Point d'entrée du serveur (§1) : `gestion-stock [start]` (défaut), `print-setup-token`,
 * `reset-admin <identifiant>` (délégués à `cli.ts`), `version`.
 *
 * `startServer()` assemble les lots : config → keystore → base → migrations (sauvegarde préalable,
 * ENF-34) → `buildApp` (jeton d'installation, URL de base) → branchements WP7 (clés de sauvegarde,
 * vérification de mot de passe), planificateur (alertes, e-mail, sauvegarde auto, ménage) → écoute.
 * Les tests d'intégration l'appellent directement ; `main()` ajoute les signaux et la console.
 *
 * TLS (WP10, §5.9) : HTTPS sur 8443 (CA locale à contraintes de nom + certificat serveur renouvelé
 * automatiquement, job `cert-check`) ; HTTP sur 8080 limité à la boucle locale (application), à la
 * page de téléchargement de la CA et à la redirection vers HTTPS (`tls/plain-http.ts`).
 */
import { hasExplicitEntry } from './runtime/entry-flag.js';
import { mkdirSync } from 'node:fs';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import type { Server as TlsServer } from 'node:tls';
import { join } from 'node:path';
import { isDirectRun } from './direct-run.js';
import type { FastifyInstance, FastifyServerOptions } from 'fastify';
import { buildApp } from './app.js';
import { DB_FILE, runCli } from './cli.js';
import { ConfigError, parseConfig, type ServerConfig } from './config.js';
import { loadOrCreateKeystore } from './crypto/keystore.js';
import { openDatabase } from './db/connection.js';
import { loadMigrations, migrate } from './db/migrate.js';
import { createReader } from './db/tx.js';
import { createHostMatcher, type AllowedHosts } from './http/host-guard.js';
import { publicInterfaceAddresses } from './http/ip-guard.js';
import { getAuthRuntime, type AuthOptions } from './http/security.js';
import { combineSites, createStaticSite, loadStaticDir } from './http/static.js';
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
import { listAssets, readAsset } from './runtime/assets.js';
import {
  certificateNames,
  hostList,
  lanHttpsUrls,
  withExtraNames,
  type CertNames,
} from './tls/lan-addresses.js';
import { createPlainHttpHandler } from './tls/plain-http.js';
import { createTlsRuntime, type TlsRuntime } from './tls/runtime.js';
import { verificationCode } from './tls/verification-code.js';
import {
  CONTROL_TOKEN_ENV,
  MIN_CONTROL_TOKEN_LENGTH,
  watchControlChannel,
} from './control-channel.js';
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
  /** Noms et adresses du certificat (défaut : machine réelle ; tests). */
  tlsNames?: () => CertNames;
  /** Intervalle du planificateur (tests). */
  schedulerIntervalMs?: number;
}

export interface RunningServer {
  app: FastifyInstance;
  /** URL HTTP de la boucle locale (port réel si 0 demandé) : application complète sur ce PC. */
  url: string;
  /** URL HTTPS de la boucle locale (certificat de la CA locale). */
  httpsUrl: string;
  tls: TlsRuntime;
  dataDir: string;
  /** Jeton d'installation tant qu'aucun compte n'existe, sinon `null`. */
  setupToken: string | null;
  scheduler: Scheduler;
  stop(): Promise<void>;
}

/** URLs affichées / citées dans les e-mails : HTTPS sur le LAN, sinon HTTP de la boucle locale. */
function serverUrls(config: ServerConfig, httpPort: number, httpsPort: number): string[] {
  if (!config.lan) return [`http://127.0.0.1:${httpPort}`];
  const urls = lanHttpsUrls(httpsPort);
  return urls.length > 0 ? urls : [`https://localhost:${httpsPort}`];
}

/** SPA compilée (`web/dist` ou assets SEA) en table mémoire ; vide si non construite. */
function loadWebFiles(): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (const name of listAssets('web/')) files.set(name.slice('web/'.length), readAsset(name));
  return files;
}

/** SPA d'un dossier explicite (`webDir`), sinon celle embarquée (assets SEA ou `web/dist`). */
function webFiles(webDir: string | undefined): ReadonlyMap<string, Buffer> {
  if (webDir === undefined) return loadWebFiles();
  return loadStaticDir(webDir) ?? new Map<string, Buffer>();
}

/** Contrôle du certificat : renouvelé si les adresses changent ou à J-30 (§5.9). */
function certCheckJobDef(app: FastifyInstance, tls: TlsRuntime): JobDef {
  return {
    name: 'cert-check',
    schedule: { kind: 'tick' },
    async run() {
      const renewed = await tls.refresh();
      if (!renewed) return 'IGNORE';
      recordCertRenewed(app, renewed.reason, renewed.notAfter, renewed.names.ips);
      return 'OK';
    },
  };
}

function recordCertRenewed(
  app: FastifyInstance,
  reason: string,
  notAfter: Date,
  ips: readonly string[],
): void {
  app.deps.withTx((tx) =>
    app.deps.audit.record(tx, null, {
      action: 'CERT_RENEWED',
      entityType: 'system',
      data: { reason, notAfter: notAfter.toISOString(), ips: ips.slice(0, 10) },
    }),
  );
}

function listen(server: HttpServer, host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const address = server.address();
      resolve(typeof address === 'object' && address ? address.port : port);
    });
  });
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

    const tls = await createTlsRuntime({
      dataDir,
      keystore,
      now: () => clock.now(),
      names: () => withExtraNames((options.tlsNames ?? certificateNames)(), config.extraNames),
      ...(config.tlsCert && config.tlsKey
        ? { custom: { certFile: config.tlsCert, keyFile: config.tlsKey } }
        : {}),
    });
    // Garde d'hôte : les noms du certificat, réévalués à chaque requête (changement d'IP).
    const allowedHosts: AllowedHosts = () => hostList(tls.wantedNames());

    const app = await buildApp({
      db,
      keystore,
      dataDir,
      clock,
      channel: 'local',
      https: tls.httpsOptions(),
      staticSite: combineSites(tls.caSite(), createStaticSite(webFiles(options.webDir))),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
      ...(config.port > 0
        ? { baseUrl: serverUrls(config, config.port, config.httpsPort)[0] ?? undefined }
        : {}),
      auth: {
        allowedHosts,
        ...options.auth,
        allowPublic: config.allowPublic,
        setupTokenStore: tokenStore,
      },
    });
    tls.attach(app.server as unknown as TlsServer);
    if (tls.startupRenewal() !== null && tls.startupRenewal() !== 'CREATED') {
      recordCertRenewed(app, tls.startupRenewal()!, tls.notAfter(), tls.wantedNames().ips);
    }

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

    await app.listen({ host: config.host, port: config.httpsPort });
    const httpsAddress = app.server.address();
    const httpsPort =
      typeof httpsAddress === 'object' && httpsAddress ? httpsAddress.port : config.httpsPort;

    // HTTP : application sur localhost seulement ; sinon page de la CA + redirection vers HTTPS.
    const httpServer = createHttpServer(
      createPlainHttpHandler({
        app,
        hostAllowed: createHostMatcher(allowedHosts),
        httpsPort: () => httpsPort,
        caSite: tls.caSite(),
        allowPublic: config.allowPublic,
      }),
    );
    httpServer.requestTimeout = 30_000;
    httpServer.headersTimeout = 10_000;
    let port: number;
    try {
      port = await listen(httpServer, config.host, config.port);
    } catch (err) {
      await app.close();
      throw err;
    }
    const urls = serverUrls(config, port, httpsPort);
    setSystemInfoProvider(app.deps, {
      lanUrls: () => (config.lan ? lanHttpsUrls(httpsPort) : urls),
      caFingerprintSha256: () => tls.caFingerprint(),
      publicExposureWarning: () => exposureWarning,
    });

    const scheduler = startAlertJobs(
      app.deps,
      [autoBackupJobDef(app), housekeepingJobDef(app), certCheckJobDef(app, tls)],
      (job, error) => app.log.error({ job, err: error }, 'Échec du job planifié'),
    );

    let stopping: Promise<void> | null = null;
    const stop = (): Promise<void> =>
      (stopping ??= (async () => {
        scheduler.stop();
        try {
          httpServer.close();
          httpServer.closeAllConnections();
          await app.close();
        } finally {
          db.close();
        }
      })());

    log(`Gestion des stocks ${appVersion()} — données : ${dataDir}`);
    for (const u of urls) log(`Adresse : ${u}`);
    log(`Sur ce PC : http://localhost:${port}`);
    const caFingerprint = tls.caFingerprint();
    if (caFingerprint) {
      if (tls.caCreated()) log('Autorité de certification locale créée (première utilisation).');
      log(`Empreinte du certificat de la CA (SHA-256) : ${caFingerprint}`);
      log(`Code de vérification des postes : ${verificationCode(caFingerprint) ?? '—'}`);
      if (config.lan) {
        log(
          `Installer le certificat sur chaque poste : http://<adresse-du-PC>:${port}/certificat.html`,
        );
      }
    }
    if (setupToken) {
      log('Première installation : ouvrez l’adresse ci-dessus et saisissez ce jeton si demandé.');
      log(`Jeton d’installation : ${setupToken}`);
      log('(à nouveau : gestion-stock print-setup-token)');
    }
    return {
      app,
      url: `http://127.0.0.1:${port}`,
      httpsUrl: `https://localhost:${httpsPort}`,
      tls,
      dataDir,
      setupToken,
      scheduler,
      stop,
    };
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

  const controlToken = env[CONTROL_TOKEN_ENV] ?? '';
  if (config.stdinControl && controlToken.length < MIN_CONTROL_TOKEN_LENGTH) {
    process.stderr.write(`--stdin-control exige ${CONTROL_TOKEN_ENV} (jeton aléatoire)\n`);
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
    if (config.stdinControl) {
      // RT3-10 : arrêt propre demandé par l'application de bureau (aussi sous Windows).
      watchControlChannel(process.stdin, controlToken, (event) =>
        shutdown(event === 'arret' ? 'Arrêt demandé' : 'Entrée standard fermée'),
      );
    }
  });
}

/* c8 ignore next 5 */
if (!hasExplicitEntry() && isDirectRun(import.meta.url)) {
  void main(process.argv.slice(2), process.env).then((code) => {
    process.exitCode = code;
  });
}
