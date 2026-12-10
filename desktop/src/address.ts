/**
 * Adresse du poste principal saisie sur un poste secondaire (logique pure, testée).
 *
 * Accepté : `nom-du-pc`, `nom-du-pc.local`, `192.168.1.20`, avec port HTTPS facultatif
 * (`nom:8443`) et préfixe `https://` facultatif (copié depuis l'écran Système). Refusé : IPv6
 * (saisir le nom du poste), adresses IPv4 publiques (le serveur ne sert que les réseaux privés,
 * §5.8), identifiants dans l'URL, chemins, caractères hors nom d'hôte.
 */
import { isIPv4 } from 'node:net';

export const DEFAULT_HTTPS_PORT = 8443;
export const DEFAULT_HTTP_PORT = 8080;

export interface ServerAddress {
  /** Nom d'hôte en minuscules ou IPv4 privée. */
  host: string;
  /** Port HTTPS de l'application. */
  httpsPort: number;
  /** Port HTTP du serveur (page et fichier de la CA, `/ca.crt`). */
  caPort: number;
}

export type AddressResult = { ok: true; address: ServerAddress } | { ok: false; error: string };

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** IPv4 des plages servies par le serveur (§5.8) : RFC 1918, lien local et boucle locale. */
export function isPrivateIPv4(ip: string): boolean {
  if (!isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number) as [number, number, number, number];
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  );
}

export function isValidHostname(host: string): boolean {
  if (host.length === 0 || host.length > 253) return false;
  const labels = host.split('.');
  // Un nom entièrement numérique serait une IPv4 mal formée.
  if (labels.every((l) => /^\d+$/.test(l))) return false;
  return labels.every((l) => LABEL.test(l));
}

export function parseServerAddress(raw: string): AddressResult {
  let text = raw.trim().toLowerCase();
  if (text.length === 0) return { ok: false, error: 'Saisissez le nom ou l’adresse du poste.' };
  if (text.length > 300) return { ok: false, error: 'Adresse trop longue.' };
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//.exec(text);
  if (scheme) {
    if (scheme[1] !== 'https' && scheme[1] !== 'http') {
      return { ok: false, error: 'Seules les adresses https:// sont acceptées.' };
    }
    text = text.slice(scheme[0].length);
  }
  // Chemin, requête ou fragment éventuels (URL copiée) : ignorés.
  text = text.replace(/[/?#].*$/, '');
  if (text.includes('@'))
    return { ok: false, error: 'L’adresse ne doit pas contenir d’identifiant.' };
  if (text.startsWith('[') || (text.match(/:/g)?.length ?? 0) > 1) {
    return { ok: false, error: 'Adresse IPv6 non prise en charge : saisissez le nom du poste.' };
  }
  const [host = '', portText] = text.split(':');
  let httpsPort = DEFAULT_HTTPS_PORT;
  if (portText !== undefined) {
    const port = Number(portText);
    if (!/^\d{1,5}$/.test(portText) || port < 1 || port > 65_535) {
      return { ok: false, error: 'Numéro de port invalide.' };
    }
    httpsPort = port;
  }
  if (isIPv4(host)) {
    if (!isPrivateIPv4(host)) {
      return {
        ok: false,
        error: 'Adresse publique refusée : le poste principal est sur le réseau du cabinet.',
      };
    }
  } else if (!isValidHostname(host)) {
    return { ok: false, error: 'Nom de poste invalide (lettres, chiffres, tirets et points).' };
  }
  return { ok: true, address: { host, httpsPort, caPort: DEFAULT_HTTP_PORT } };
}

/** Origine HTTPS de l'application sur le poste principal. */
export function httpsOrigin(address: Pick<ServerAddress, 'host' | 'httpsPort'>): string {
  return `https://${address.host}:${address.httpsPort}`;
}
