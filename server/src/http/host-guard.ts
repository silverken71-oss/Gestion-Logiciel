/**
 * Garde d'hôte (§5.8) : l'en-tête `Host` doit désigner un nom du certificat (nom du PC,
 * `nom.local`, IP LAN, `localhost`, boucle locale) ; sinon 421 `MISDIRECTED_REQUEST`.
 * Empêche le DNS rebinding : une page Internet résolue vers l'IP du cabinet n'est pas servie.
 */
import { certificateNames, hostList } from '../tls/lan-addresses.js';
import { normalizeIp } from './ip-guard.js';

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

/** Noms servis par défaut : ceux que le certificat serveur porte (§5.9, `tls/lan-addresses`). */
export function defaultAllowedHosts(): string[] {
  return hostList(certificateNames());
}

/** Liste fixe, ou fonction évaluée à chaque requête (adresses IP qui changent : DHCP). */
export type AllowedHosts = readonly string[] | (() => readonly string[]);

function toSet(list: readonly string[]): Set<string> {
  return new Set(list.map((h) => hostnameOf(h) ?? h.toLowerCase()));
}

export function createHostMatcher(allowed: AllowedHosts): (host: string | undefined) => boolean {
  const fixed = typeof allowed === 'function' ? null : toSet(allowed);
  return (host) => {
    const name = hostnameOf(host);
    if (name === null) return false;
    return (fixed ?? toSet((allowed as () => readonly string[])())).has(name);
  };
}
