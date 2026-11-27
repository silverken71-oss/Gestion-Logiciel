/**
 * Garde d'IP (§5.8, ENF-08) : seules les sources loopback, RFC 1918, 169.254/16, fc00::/7 et
 * fe80::/10 sont servies ; sinon 403 `IP_FORBIDDEN`. `allowPublic` (option `--allow-public`)
 * lève le refus : le démarrage doit alors afficher un bandeau admin et auditer
 * `PUBLIC_EXPOSURE_WARNING` (voir `publicInterfaceAddresses`).
 */
import { isIPv4, isIPv6 } from 'node:net';
import { networkInterfaces } from 'node:os';

function ipv4Octets(ip: string): number[] | null {
  if (!isIPv4(ip)) return null;
  return ip.split('.').map(Number);
}

/** Retire le préfixe IPv4 mappé (`::ffff:192.168.1.2`) et la zone (`fe80::1%eth0`). */
export function normalizeIp(ip: string): string {
  const noZone = ip.split('%', 1)[0]!.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(noZone);
  return mapped ? mapped[1]! : noZone;
}

export function isLoopback(ip: string): boolean {
  const n = normalizeIp(ip);
  const o = ipv4Octets(n);
  if (o) return o[0] === 127;
  return n === '::1';
}

/** Adresse de boucle locale, privée ou lien-local (IPv4 et IPv6). */
export function isPrivateAddress(ip: string): boolean {
  const n = normalizeIp(ip);
  const o = ipv4Octets(n);
  if (o) {
    const [a, b] = o as [number, number];
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  if (!isIPv6(n)) return false;
  if (n === '::1') return true;
  const first = parseInt(n.split(':', 1)[0] || '0', 16);
  // fc00::/7 (adresses uniques locales) et fe80::/10 (lien-local).
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
}

/** Adresses publiques portées par les interfaces de la machine (avertissement au démarrage). */
export function publicInterfaceAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const addr of list ?? []) {
      if (!isPrivateAddress(addr.address)) out.push(addr.address);
    }
  }
  return out;
}
