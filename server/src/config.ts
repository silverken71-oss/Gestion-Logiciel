/**
 * Configuration de démarrage (§1) : répertoire de données, adresse et port d'écoute.
 * Priorité : option de ligne de commande > variable d'environnement > défaut.
 *
 *   gestion-stock [start] [--data-dir <dossier>] [--port <n>] [--lan] [--host <adresse>]
 *                         [--allow-public]
 *
 * Variables : `GS_DATA_DIR`, `GS_PORT`, `GS_LISTEN` (`lan` = toutes les interfaces), `GS_HOST`.
 * Par défaut le serveur n'écoute que sur 127.0.0.1:8080 ; `--lan` ouvre toutes les interfaces
 * (les gardes d'IP et d'hôte restent actives, seuls les réseaux privés sont servis).
 */
import { defaultDataDir } from './cli.js';

export const DEFAULT_HTTP_PORT = 8080;
export const LOOPBACK_HOST = '127.0.0.1';
export const LAN_HOST = '0.0.0.0';

export interface ServerConfig {
  command: string;
  positional: string[];
  dataDir: string;
  host: string;
  port: number;
  /** Écoute sur toutes les interfaces (`--lan`, ou `--host` non loopback). */
  lan: boolean;
  /** `--allow-public` : sert aussi les IP publiques (bandeau et audit). */
  allowPublic: boolean;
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
  let lan = env.GS_LISTEN === 'lan';
  let allowPublic = false;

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
      case '--host':
        host = inline ?? value(++i, name);
        break;
      case '--lan':
        lan = true;
        break;
      case '--allow-public':
        allowPublic = true;
        break;
      default:
        if (arg.startsWith('--')) throw new ConfigError(`Option inconnue : ${arg}`);
        positional.push(arg);
    }
  }

  const resolvedHost = host ?? env.GS_HOST ?? (lan ? LAN_HOST : LOOPBACK_HOST);
  return {
    command: positional.shift() ?? 'start',
    positional,
    dataDir: dataDir ?? env.GS_DATA_DIR ?? defaultDataDir(platform, env),
    host: resolvedHost,
    port: parsePort(port ?? env.GS_PORT ?? String(DEFAULT_HTTP_PORT), 'Port'),
    lan: resolvedHost !== LOOPBACK_HOST && resolvedHost !== 'localhost' && resolvedHost !== '::1',
    allowPublic,
  };
}
