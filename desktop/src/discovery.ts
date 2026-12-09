/**
 * Recherche du poste principal sur le réseau du cabinet (logique pure, testée) : adresses
 * candidates du sous-réseau /24 de chaque interface IPv4 privée de ce poste (254 au plus par
 * interface). Chaque candidate est ensuite interrogée sur `/ca.crt` (port HTTP 8080, servi en
 * clair au réseau local par le serveur) : aucune dépendance (pas de mDNS), aucune requête hors
 * réseau privé.
 */
import type { NetworkInterfaceInfo } from 'node:os';
import { isPrivateIPv4 } from './address.js';

export const MAX_CANDIDATES = 1024;

export function candidateHosts(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>,
  max: number = MAX_CANDIDATES,
): string[] {
  const own = new Set<string>();
  const prefixes = new Set<string>();
  for (const list of Object.values(interfaces)) {
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal || !isPrivateIPv4(info.address)) continue;
      if (info.address.startsWith('127.') || info.address.startsWith('169.254.')) continue;
      own.add(info.address);
      prefixes.add(info.address.split('.').slice(0, 3).join('.'));
    }
  }
  const out: string[] = [];
  for (const prefix of prefixes) {
    for (let i = 1; i <= 254 && out.length < max; i++) {
      const ip = `${prefix}.${i}`;
      if (!own.has(ip)) out.push(ip);
    }
  }
  return out;
}
