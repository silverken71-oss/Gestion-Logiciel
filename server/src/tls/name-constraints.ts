/**
 * Extension X.509 NameConstraints (RFC 5280 §4.2.1.10), encodée à la main en DER : `@peculiar/x509`
 * n'expose pas cette extension et on s'interdit d'ajouter une dépendance (liste fermée).
 * Seuls les sous-arbres permis `dNSName` et `iPAddress` sont gérés : c'est tout ce dont la CA locale
 * a besoin. L'extension est marquée critique par l'appelant.
 */
import { isIPv4, isIPv6 } from 'node:net';

export const OID_NAME_CONSTRAINTS = '2.5.29.30';

const TAG_SEQUENCE = 0x30;
const TAG_PERMITTED = 0xa0; // [0] IMPLICIT
const TAG_DNS = 0x82; // [2] IMPLICIT IA5String
const TAG_IP = 0x87; // [7] IMPLICIT OCTET STRING

export interface PermittedNames {
  /** Suffixes DNS permis (`local` couvre `x.local`) ou noms complets. */
  dns: readonly string[];
  /** Plages CIDR IPv4 / IPv6. */
  cidrs: readonly string[];
}

function lengthBytes(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), lengthBytes(content.length), content]);
}

function ipv4Bytes(ip: string): Buffer {
  return Buffer.from(ip.split('.').map(Number));
}

function ipv6Bytes(ip: string): Buffer {
  const [head = '', tail = ''] = ip.split('::');
  const part = (s: string): number[] => (s === '' ? [] : s.split(':').map((h) => parseInt(h, 16)));
  const left = part(head);
  const right = ip.includes('::') ? part(tail) : [];
  const groups = ip.includes('::')
    ? [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right]
    : left;
  const out = Buffer.alloc(16);
  groups.forEach((g, i) => out.writeUInt16BE(g, i * 2));
  return out;
}

function maskBytes(prefix: number, length: number): Buffer {
  const m = Buffer.alloc(length);
  for (let i = 0; i < prefix; i++) m[i >> 3] = (m[i >> 3] ?? 0) | (0x80 >> (i & 7));
  return m;
}

/** `10.0.0.0/8` → adresse puis masque (RFC 5280 : 8 octets en IPv4, 32 en IPv6). */
function cidrBytes(cidr: string): Buffer {
  const [ip = '', bits = ''] = cidr.split('/');
  const prefix = Number(bits);
  if (isIPv4(ip) && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
    return Buffer.concat([ipv4Bytes(ip), maskBytes(prefix, 4)]);
  }
  if (isIPv6(ip) && Number.isInteger(prefix) && prefix >= 0 && prefix <= 128) {
    return Buffer.concat([ipv6Bytes(ip), maskBytes(prefix, 16)]);
  }
  throw new Error(`Plage réseau invalide : ${cidr}`);
}

function subtree(generalName: Buffer): Buffer {
  return tlv(TAG_SEQUENCE, generalName);
}

/** DER de la valeur de l'extension NameConstraints (sous-arbres permis uniquement). */
export function encodeNameConstraints(permitted: PermittedNames): Buffer {
  const subtrees = [
    ...permitted.dns.map((d) => subtree(tlv(TAG_DNS, Buffer.from(d, 'ascii')))),
    ...permitted.cidrs.map((c) => subtree(tlv(TAG_IP, cidrBytes(c)))),
  ];
  return tlv(TAG_SEQUENCE, tlv(TAG_PERMITTED, Buffer.concat(subtrees)));
}

interface Tlv {
  tag: number;
  start: number;
  end: number;
}

function readTlv(buf: Buffer, offset: number): Tlv {
  const tag = buf[offset];
  const first = buf[offset + 1];
  if (tag === undefined || first === undefined) throw new Error('DER tronqué');
  let length = first;
  let header = 2;
  if (first & 0x80) {
    const n = first & 0x7f;
    if (n < 1 || n > 4) throw new Error('DER : longueur non prise en charge');
    length = 0;
    for (let i = 0; i < n; i++) length = length * 256 + (buf[offset + 2 + i] ?? 0);
    header += n;
  }
  const start = offset + header;
  if (start + length > buf.length) throw new Error('DER tronqué');
  return { tag, start, end: start + length };
}

/** Relit les noms DNS permis d'une valeur NameConstraints produite par `encodeNameConstraints`. */
export function parsePermittedDns(der: Uint8Array): string[] {
  const buf = Buffer.from(der);
  const seq = readTlv(buf, 0);
  const out: string[] = [];
  let pos = seq.start;
  while (pos < seq.end) {
    const group = readTlv(buf, pos);
    if (group.tag === TAG_PERMITTED) {
      let p = group.start;
      while (p < group.end) {
        const st = readTlv(buf, p);
        const name = readTlv(buf, st.start);
        if (name.tag === TAG_DNS) out.push(buf.toString('ascii', name.start, name.end));
        p = st.end;
      }
    }
    pos = group.end;
  }
  return out;
}

/** `name` est-il couvert par un des suffixes DNS permis (nom identique ou sous-domaine) ? */
export function dnsPermitted(permitted: readonly string[], name: string): boolean {
  const n = name.toLowerCase();
  return permitted.some((p) => n === p || n.endsWith(`.${p}`));
}
