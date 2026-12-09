/**
 * Recherche du poste principal sur le réseau du cabinet (logique pure, testée) : adresses
 * candidates du sous-réseau /24 de chaque interface IPv4 privée de ce poste (254 au plus par
 * interface). Chaque candidate est ensuite interrogée sur `/ca.crt` (port HTTP 8080, servi en
 * clair au réseau local par le serveur) : aucune dépendance (pas de mDNS), aucune requête hors
 * réseau privé.
 *
 * RT3-12 : les interfaces virtuelles (VPN, Docker, machines virtuelles, WSL) sont ignorées : pas
 * de requêtes non sollicitées vers le réseau d'une entreprise ou d'un hôte de conteneurs.
 * Les réponses ne sont JAMAIS une preuve d'identité (RT3-03) : seul le code de vérification saisi
 * authentifie le poste principal.
 */
import type { NetworkInterfaceInfo } from 'node:os';
import { isPrivateIPv4 } from './address.js';

export const MAX_CANDIDATES = 1024;

/** Noms d'interfaces virtuelles connues (Linux, macOS, Windows). */
const VIRTUAL_NAME =
  /^(docker|br-|veth|virbr|vboxnet|vmnet|vnic|tun|tap|wg|utun|ipsec|ppp|zt|tailscale|ham|cni|flannel|cali|kube|lxc|lxd|podman|bridge\d|awdl|llw|anpi|gif|stf)|vethernet|virtualbox|vmware|hyper-v|wsl|zerotier|wireguard|openvpn|nordlynx|protonvpn|forticlient|cisco|anyconnect|globalprotect|pangp|tap-windows|tailscale|hamachi|npcap|loopback/i;

/** Préfixes MAC (OUI) de cartes virtuelles : VMware, VirtualBox, Hyper-V, Parallels, Docker, Xen. */
const VIRTUAL_MAC =
  /^(00:05:69|00:0c:29|00:1c:14|00:50:56|08:00:27|0a:00:27|00:15:5d|00:1c:42|02:42|00:16:3e)/i;

/** Interface virtuelle (VPN, conteneur, machine virtuelle) à ne pas balayer ? */
export function isVirtualInterface(name: string, info: Pick<NetworkInterfaceInfo, 'mac'>): boolean {
  if (VIRTUAL_NAME.test(name)) return true;
  const mac = (info.mac ?? '').toLowerCase();
  // Pas d'adresse matérielle : tunnel (VPN) ou interface logicielle.
  if (mac === '' || mac === '00:00:00:00:00:00') return true;
  return VIRTUAL_MAC.test(mac);
}

export function candidateHosts(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>,
  max: number = MAX_CANDIDATES,
): string[] {
  const own = new Set<string>();
  const prefixes = new Set<string>();
  for (const [name, list] of Object.entries(interfaces)) {
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal || !isPrivateIPv4(info.address)) continue;
      if (info.address.startsWith('127.') || info.address.startsWith('169.254.')) continue;
      if (isVirtualInterface(name, info)) continue;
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
