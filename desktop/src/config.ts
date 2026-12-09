/**
 * Configuration de l'application de bureau (fichier JSON dans le dossier utilisateur de l'OS),
 * relue et revalidée à chaque démarrage (logique pure, testée). Trois modes :
 *  - `principal` : l'application démarre le serveur (données dans le dossier utilisateur) ;
 *  - `secondaire` : elle affiche le poste principal en HTTPS, CA du cabinet épinglée ;
 *  - `service-local` : migration 0.1.x, elle affiche le service système déjà installé sur ce PC
 *    (`http://localhost`, boucle locale : pas de TLS à épingler).
 */
import {
  DEFAULT_HTTP_PORT,
  DEFAULT_HTTPS_PORT,
  httpsOrigin,
  parseServerAddress,
} from './address.js';
import { parseCaPem, sameFingerprint } from './pinning.js';

export const CONFIG_FILE = 'configuration-bureau.json';
export const CONFIG_VERSION = 1;

export interface PrincipalConfig {
  version: 1;
  mode: 'principal';
  autoStart: boolean;
  httpPort: number;
  httpsPort: number;
}

export interface SecondaireConfig {
  version: 1;
  mode: 'secondaire';
  host: string;
  httpsPort: number;
  caPem: string;
  caFingerprint: string;
}

export interface ServiceLocalConfig {
  version: 1;
  mode: 'service-local';
  httpPort: number;
}

export type DesktopConfig = PrincipalConfig | SecondaireConfig | ServiceLocalConfig;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function port(v: unknown, fallback: number): number | null {
  if (v === undefined) return fallback;
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65_535 ? v : null;
}

/** Configuration validée, ou `null` (absente, illisible ou altérée → assistant). */
export function parseDesktopConfig(raw: unknown, now: Date = new Date()): DesktopConfig | null {
  if (!isRecord(raw) || raw.version !== CONFIG_VERSION) return null;
  switch (raw.mode) {
    case 'principal': {
      const httpPort = port(raw.httpPort, DEFAULT_HTTP_PORT);
      const httpsPort = port(raw.httpsPort, DEFAULT_HTTPS_PORT);
      if (httpPort === null || httpsPort === null || httpPort === httpsPort) return null;
      return {
        version: 1,
        mode: 'principal',
        autoStart: raw.autoStart !== false,
        httpPort,
        httpsPort,
      };
    }
    case 'secondaire': {
      if (typeof raw.host !== 'string' || typeof raw.caPem !== 'string') return null;
      if (typeof raw.caFingerprint !== 'string') return null;
      const parsed = parseServerAddress(raw.host);
      const httpsPort = port(raw.httpsPort, DEFAULT_HTTPS_PORT);
      if (!parsed.ok || parsed.address.host !== raw.host || httpsPort === null) return null;
      const ca = parseCaPem(raw.caPem, now);
      // Empreinte enregistrée = empreinte confirmée par l'utilisateur : toute altération est refusée.
      if (!ca.ok || !sameFingerprint(ca.fingerprint, raw.caFingerprint)) return null;
      return {
        version: 1,
        mode: 'secondaire',
        host: parsed.address.host,
        httpsPort,
        caPem: ca.pem,
        caFingerprint: ca.fingerprint,
      };
    }
    case 'service-local': {
      const httpPort = port(raw.httpPort, DEFAULT_HTTP_PORT);
      return httpPort === null ? null : { version: 1, mode: 'service-local', httpPort };
    }
    default:
      return null;
  }
}

/** Adresse chargée dans la fenêtre. Sur ce PC : HTTP `localhost` (contexte sécurisé, §5.9). */
export function appUrl(config: DesktopConfig): string {
  switch (config.mode) {
    case 'principal':
    case 'service-local':
      return `http://localhost:${config.httpPort}/`;
    case 'secondaire':
      return `${httpsOrigin(config)}/`;
  }
}

export function appOrigin(config: DesktopConfig): string {
  return new URL(appUrl(config)).origin;
}
