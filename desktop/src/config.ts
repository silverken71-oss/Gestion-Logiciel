/**
 * Configuration de l'application de bureau (fichier JSON dans le dossier utilisateur de l'OS),
 * relue et revalidée à chaque démarrage (logique pure, testée). Deux modes :
 *  - `principal` : l'application démarre le serveur (données dans le dossier utilisateur) et
 *    l'affiche en HTTPS sur `127.0.0.1`, CA locale lue dans son propre dossier de données et
 *    épinglée (RT3-01) ;
 *  - `secondaire` : elle affiche le poste principal en HTTPS, CA du cabinet épinglée après saisie
 *    du code de vérification (RT3-03). Le service 0.1.x déjà installé sur ce PC est un poste
 *    secondaire d'adresse `127.0.0.1` (RT3-02 : l'ancien mode `service-local`, sans
 *    authentification, est supprimé ; une configuration qui l'utilise rouvre l'assistant).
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

export type DesktopConfig = PrincipalConfig | SecondaireConfig;

/** Adresse de boucle locale du poste principal : littérale (jamais `localhost` → `::1`). */
export const LOCAL_HOST = '127.0.0.1';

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
    default:
      return null;
  }
}

/**
 * Adresse chargée dans la fenêtre : toujours HTTPS avec CA épinglée. Sur ce PC : `127.0.0.1`
 * littéral, CA lue dans le dossier de données de l'application (RT3-01).
 */
export function appUrl(config: DesktopConfig): string {
  return config.mode === 'principal'
    ? `https://${LOCAL_HOST}:${config.httpsPort}/`
    : `${httpsOrigin(config)}/`;
}

export function appOrigin(config: DesktopConfig): string {
  return new URL(appUrl(config)).origin;
}
