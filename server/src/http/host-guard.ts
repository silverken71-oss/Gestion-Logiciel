/**
 * Garde d'hôte (§5.8) : l'en-tête `Host` doit désigner un nom du certificat (nom du PC,
 * `nom.local`, IP LAN, `localhost`, boucle locale) ; sinon 421 `MISDIRECTED_REQUEST`.
 * Empêche le DNS rebinding : une page Internet résolue vers l'IP du cabinet n'est pas servie.
 */
import { hostname, networkInterfaces } from 'node:os';
import { isPrivateAddress, normalizeIp } from './ip-guard.js';

/** Extrait le nom d'hôte (sans port, sans crochets IPv6, minuscules) ; `null` si invalide. */
export function hostnameOf(hostHeader: string | undefined): string | null {
  if (!hostHeader) return null;
  const h = hostHeader.trim().toLowerCase();
  if (h.length === 0 || h.length > 260) return null;
  const v6 = /^\[([0-9a-f:.%a-z]+)\](?::(\d{1,5}))?$/.exec(h);
  if (v6) return normalizeIp(v6[1]!);
  const m = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/.exec(h);
  return m ? m[1]!.replace(/\.$/, '') : null;
}

/** Noms servis par défaut : ceux que le certificat serveur porte (WP10, §5.9). */
export function defaultAllowedHosts(): string[] {
  const names = new Set<string>(['localhost', '127.0.0.1', '::1']);
  const host = hostname().toLowerCase();
  if (host) {
    names.add(host);
    names.add(host.endsWith('.local') ? host : `${host}.local`);
  }
  for (const list of Object.values(networkInterfaces())) {
    for (const addr of list ?? []) {
      if (isPrivateAddress(addr.address)) names.add(normalizeIp(addr.address));
    }
  }
  return [...names];
}

export function createHostMatcher(
  allowed: readonly string[],
): (host: string | undefined) => boolean {
  const set = new Set(allowed.map((h) => hostnameOf(h) ?? h.toLowerCase()));
  return (host) => {
    const name = hostnameOf(host);
    return name !== null && set.has(name);
  };
}
