/**
 * Noms et adresses du cabinet (§5.9) : ce qui figure dans le certificat serveur et dans la garde
 * d'hôte. Seules les adresses que la CA locale a le droit de certifier sont retenues : IPv4 RFC 1918
 * et IPv6 locales uniques (fc00::/7) ; ni lien-local (zone d'interface), ni adresse publique.
 */
import { isIPv4, isIPv6 } from 'node:net';
import { hostname as osHostname, networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import { normalizeIp } from '../http/ip-guard.js';

export interface CertNames {
  /** Noms DNS (minuscules, triés, sans doublon) : nom du PC, `nom.local`, `localhost`. */
  dns: string[];
  /** Adresses IP (forme canonique, triées) : LAN + boucle locale. */
  ips: string[];
}

export const LOOPBACK_V4 = '127.0.0.1';
export const LOOPBACK_V6 = '::1';
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Forme canonique d'une IP (IPv6 compressée, IPv4 mappée ramenée en IPv4). */
export function canonicalIp(ip: string): string {
  const n = normalizeIp(ip);
  if (isIPv6(n)) return new URL(`http://[${n}]`).hostname.slice(1, -1);
  return n;
}

/** Nom de machine utilisable comme nom DNS (un seul libellé), ou `null`. */
export function sanitizeHostname(raw: string): string | null {
  const first = raw.trim().toLowerCase().split('.', 1)[0] ?? '';
  return DNS_LABEL.test(first) ? first : null;
}

function isRfc1918(ip: string): boolean {
  if (!isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number) as [number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function isUniqueLocalV6(ip: string): boolean {
  if (!isIPv6(ip)) return false;
  const first = parseInt(ip.split(':', 1)[0] || '0', 16);
  return (first & 0xfe00) === 0xfc00;
}

type Interfaces = NodeJS.Dict<NetworkInterfaceInfo[]>;

/** Adresses LAN certifiables des interfaces (hors boucle locale). */
export function lanAddresses(interfaces: Interfaces = networkInterfaces()): string[] {
  const out = new Set<string>();
  for (const list of Object.values(interfaces)) {
    for (const a of list ?? []) {
      if (a.internal) continue;
      const ip = canonicalIp(a.address);
      if (isRfc1918(ip) || isUniqueLocalV6(ip)) out.add(ip);
    }
  }
  return [...out].sort();
}

export interface CertNamesOptions {
  hostname?: string;
  interfaces?: Interfaces;
}

/** Noms du certificat serveur : nom du PC, `nom.local`, `localhost`, IP LAN, boucle locale. */
export function certificateNames(options: CertNamesOptions = {}): CertNames {
  const dns = new Set<string>(['localhost']);
  const host = sanitizeHostname(options.hostname ?? osHostname());
  if (host) {
    dns.add(host);
    dns.add(`${host}.local`);
  }
  const ips = new Set<string>([LOOPBACK_V4, LOOPBACK_V6, ...lanAddresses(options.interfaces)]);
  return { dns: [...dns].sort(), ips: [...ips].sort() };
}

const DNS_NAME =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Ajoute des noms déclarés par l'administrateur (`--extra-name`, `GS_EXTRA_NAMES`) : indispensable
 * en conteneur, où l'adresse du serveur vue de l'extérieur n'est pas celle de ses interfaces.
 * Seules les IP privées certifiables et les noms DNS valides sont retenus.
 */
export function withExtraNames(base: CertNames, extra: readonly string[]): CertNames {
  const dns = new Set(base.dns);
  const ips = new Set(base.ips);
  for (const raw of extra) {
    const value = raw.trim().toLowerCase();
    if (isIPv4(value) || isIPv6(value)) {
      const ip = canonicalIp(value);
      if (isRfc1918(ip) || isUniqueLocalV6(ip)) ips.add(ip);
    } else if (value.length <= 253 && DNS_NAME.test(value)) {
      dns.add(value);
    }
  }
  return { dns: [...dns].sort(), ips: [...ips].sort() };
}

export function sameNames(a: CertNames, b: CertNames): boolean {
  return a.dns.join('|') === b.dns.join('|') && a.ips.join('|') === b.ips.join('|');
}

/** Tous les noms servis (garde d'hôte) : DNS + IP, IPv6 sans crochets. */
export function hostList(names: CertNames): string[] {
  return [...names.dns, ...names.ips];
}

/** URLs HTTPS du serveur pour chaque IP LAN (affichage, e-mails, écran Système). */
export function lanHttpsUrls(port: number, interfaces?: Interfaces): string[] {
  return lanAddresses(interfaces).map((ip) => `https://${isIPv6(ip) ? `[${ip}]` : ip}:${port}`);
}
