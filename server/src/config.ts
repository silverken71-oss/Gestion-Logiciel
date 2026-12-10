/**
 * Configuration de démarrage (§1) : répertoire de données, adresse et port d'écoute.
 * Priorité : option de ligne de commande > variable d'environnement > défaut.
 *
 *   gestion-stock [start] [--data-dir <dossier>] [--port <n>] [--https-port <n>] [--lan]
 *                         [--host <adresse>] [--allow-public] [--tls-cert <pem> --tls-key <pem>]
 *                         [--stdin-control]
 *
 * Variables : `GS_DATA_DIR`, `GS_PORT`, `GS_HTTPS_PORT`, `GS_LISTEN` (`lan` = toutes les
 * interfaces), `GS_HOST`. Deux écoutes : HTTPS (8443, CA locale générée au 1er démarrage) pour le
 * réseau, et HTTP (8080) qui ne sert que la boucle locale, la page de la CA et une redirection
 * vers HTTPS. Par défaut seule la boucle locale écoute ; `--lan` ouvre toutes les interfaces
 * (les gardes d'IP et d'hôte restent actives, seuls les réseaux privés sont servis).
 * `--extra-name <nom|ip>` (répétable) / `GS_EXTRA_NAMES` : noms ajoutés au certificat (Docker).
 * `--port 0` sans `--https-port` : ports éphémères pour les deux (tests).
 */
import { defaultDataDir } from './cli.js';

export const DEFAULT_HTTP_PORT = 8080;
export const DEFAULT_HTTPS_PORT = 8443;
export const LOOPBACK_HOST = '127.0.0.1';
export const LAN_HOST = '0.0.0.0';

export interface ServerConfig {
  command: string;
  positional: string[];
  dataDir: string;
  host: string;
  /** Port HTTP (redirection, page de la CA, application sur localhost). */
  port: number;
  /** Port HTTPS. */
  httpsPort: number;
  /** Certificat et clé fournis par l'administrateur (sinon CA locale). */
  tlsCert: string | null;
  tlsKey: string | null;
  /** Noms ou IP supplémentaires du certificat et de la garde d'hôte (conteneur). */
  extraNames: string[];
  /** Écoute sur toutes les interfaces (`--lan`, ou `--host` non loopback). */
  lan: boolean;
  /** `--allow-public` : sert aussi les IP publiques (bandeau et audit). */
  allowPublic: boolean;
  /**
   * `--stdin-control` (application de bureau, RT3-10) : arrêt propre sur la ligne
   * `arret <GS_CONTROL_TOKEN>` reçue sur l'entrée standard, ou à sa fermeture (parent arrêté).
   */
  stdinControl: boolean;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function parsePort(raw: string | undefined, label: string): number {
  const n = Number(raw);
  if (raw === undefined || !/^\d{1,5}$/.test(raw) || n > 65_535) {
    throw new ConfigError(`${label} invalide : « ${raw ?? ''} » (0–65535 attendu)`);
  }
  return n;
}

export function parseConfig(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
): ServerConfig {
  const positional: string[] = [];
  let dataDir: string | undefined;
  let host: string | undefined;
  let port: string | undefined;
  let httpsPort: string | undefined;
  let tlsCert: string | undefined;
  let tlsKey: string | undefined;
  const extraNames: string[] = (env.GS_EXTRA_NAMES ?? '')
    .split(',')
    .map((n) => n.trim())
    .filter((n) => n.length > 0);
  let lan = env.GS_LISTEN === 'lan';
  let allowPublic = false;
  let stdinControl = false;

  const value = (i: number, name: string): string => {
    const v = argv[i];
    if (v === undefined || v.startsWith('--')) throw new ConfigError(`${name} attend une valeur`);
    return v;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    const inline = eq > 0 ? arg.slice(eq + 1) : undefined;
    switch (name) {
      case '--data-dir':
        dataDir = inline ?? value(++i, name);
        break;
      case '--port':
        port = inline ?? value(++i, name);
        break;
      case '--https-port':
        httpsPort = inline ?? value(++i, name);
        break;
      case '--tls-cert':
        tlsCert = inline ?? value(++i, name);
        break;
      case '--tls-key':
        tlsKey = inline ?? value(++i, name);
        break;
      case '--extra-name':
        extraNames.push(inline ?? value(++i, name));
        break;
      case '--host':
        host = inline ?? value(++i, name);
        break;
      case '--lan':
        lan = true;
        break;
      case '--allow-public':
        allowPublic = true;
        break;
      case '--stdin-control':
        stdinControl = true;
        break;
      default:
        if (arg.startsWith('--')) throw new ConfigError(`Option inconnue : ${arg}`);
        positional.push(arg);
    }
  }

  if ((tlsCert === undefined) !== (tlsKey === undefined)) {
    throw new ConfigError('--tls-cert et --tls-key vont ensemble');
  }
  const httpPort = parsePort(port ?? env.GS_PORT ?? String(DEFAULT_HTTP_PORT), 'Port');
  const httpsRaw = httpsPort ?? env.GS_HTTPS_PORT;
  const resolvedHost = host ?? env.GS_HOST ?? (lan ? LAN_HOST : LOOPBACK_HOST);
  return {
    command: positional.shift() ?? 'start',
    positional,
    dataDir: dataDir ?? env.GS_DATA_DIR ?? defaultDataDir(platform, env),
    host: resolvedHost,
    port: httpPort,
    httpsPort:
      httpsRaw === undefined
        ? httpPort === 0
          ? 0
          : DEFAULT_HTTPS_PORT
        : parsePort(httpsRaw, 'Port HTTPS'),
    tlsCert: tlsCert ?? null,
    tlsKey: tlsKey ?? null,
    extraNames,
    lan: resolvedHost !== LOOPBACK_HOST && resolvedHost !== 'localhost' && resolvedHost !== '::1',
    allowPublic,
    stdinControl,
  };
}
