/**
 * CA locale du cabinet (§5.9) : ECDSA P-256, 10 ans, générée au 1er démarrage.
 * Extension NameConstraints critique : elle ne peut certifier que le nom du PC, `*.local`,
 * `localhost` et les plages privées (10/8, 172.16/12, 192.168/16, 127/8, ::1, fc00::/7). Si sa clé
 * fuit, elle ne permet pas d'usurper un site Internet.
 *
 * Stockage (`<data>/tls/`, dossier 0700) : `ca.crt` (public), `ca.key.enc` (clé privée PKCS#8
 * chiffrée AES-256-GCM par la sous-clé HKDF `tls-ca`, fichier 0600). Sous Windows les ACL du
 * dossier sont posées par l'installateur.
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import './reflect-shim.js';
import * as x509 from '@peculiar/x509';
import { open, seal } from '../crypto/aead.js';
import type { Keystore } from '../crypto/keystore.js';
import { sanitizeHostname } from './lan-addresses.js';
import {
  dnsPermitted,
  encodeNameConstraints,
  OID_NAME_CONSTRAINTS,
  parsePermittedDns,
} from './name-constraints.js';

export const CA_VALIDITY_YEARS = 10;
export const CA_SUBJECT = 'CN=Gestion des stocks - CA locale';
export const PRIVATE_NETWORKS = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '127.0.0.0/8',
  '::1/128',
  'fc00::/7',
] as const;
const KEY_ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const;
export const SIGNING_ALGORITHM = { name: 'ECDSA', hash: 'SHA-256' } as const;
const IS_POSIX = process.platform !== 'win32';
const CA_KEY_AAD = 'tls-ca';

const subtle = globalThis.crypto.subtle;

export interface LocalCa {
  cert: x509.X509Certificate;
  certPem: string;
  privateKey: CryptoKey;
  /** SHA-256 du certificat, `AB:CD:…` (à comparer avec l'écran Système). */
  fingerprintSha256: string;
  /** Suffixes DNS que la CA a le droit de certifier. */
  permittedDns: string[];
  /** `true` si la CA vient d'être (re)générée : à réinstaller sur les postes. */
  created: boolean;
}

export function tlsDir(dataDir: string): string {
  return join(dataDir, 'tls');
}

export function ensureTlsDir(dataDir: string): string {
  const dir = tlsDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (IS_POSIX) chmodSync(dir, 0o700);
  return dir;
}

/** Écriture atomique, droits 0600 dès la création. */
export function writePrivateFile(path: string, data: string | Uint8Array): void {
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  if (IS_POSIX) chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

/** Corrige des droits trop ouverts (POSIX) sur un fichier sensible. */
export function tightenPermissions(path: string): void {
  if (IS_POSIX && existsSync(path) && (statSync(path).mode & 0o077) !== 0) chmodSync(path, 0o600);
}

export function randomSerial(): string {
  const bytes = randomBytes(16);
  bytes[0] = (bytes[0]! & 0x7f) | 0x40; // positif, jamais nul
  return bytes.toString('hex');
}

export function toPem(label: string, der: ArrayBuffer | Uint8Array): string {
  const b64 = Buffer.from(der instanceof Uint8Array ? der : new Uint8Array(der)).toString('base64');
  return `-----BEGIN ${label}-----\n${b64.match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----\n`;
}

export function fingerprintOf(cert: x509.X509Certificate): string {
  const hex = createHash('sha256').update(new Uint8Array(cert.rawData)).digest('hex').toUpperCase();
  return hex.match(/../g)!.join(':');
}

export function generateKeyPair(): Promise<CryptoKeyPair> {
  return subtle.generateKey(KEY_ALGORITHM, true, ['sign', 'verify']);
}

export async function exportPkcs8(key: CryptoKey): Promise<Buffer> {
  return Buffer.from(await subtle.exportKey('pkcs8', key));
}

async function importPrivateKey(pkcs8: Uint8Array): Promise<CryptoKey> {
  return subtle.importKey('pkcs8', pkcs8, KEY_ALGORITHM, true, ['sign']);
}

/** Suffixes DNS permis : nom du PC, `local`, `localhost`. */
export function permittedDnsFor(hostname: string): string[] {
  const host = sanitizeHostname(hostname);
  return [...new Set([...(host ? [host] : []), 'local', 'localhost'])];
}

export async function generateCa(
  now: Date,
  hostname: string,
): Promise<{ cert: x509.X509Certificate; privateKey: CryptoKey }> {
  const keys = await generateKeyPair();
  const notAfter = new Date(now);
  notAfter.setUTCFullYear(notAfter.getUTCFullYear() + CA_VALIDITY_YEARS);
  const constraints = encodeNameConstraints({
    dns: permittedDnsFor(hostname),
    cidrs: PRIVATE_NETWORKS,
  });
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: randomSerial(),
    name: CA_SUBJECT,
    notBefore: new Date(now.getTime() - 5 * 60_000),
    notAfter,
    keys,
    signingAlgorithm: SIGNING_ALGORITHM,
    extensions: [
      new x509.BasicConstraintsExtension(true, 0, true),
      new x509.KeyUsagesExtension(
        x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign,
        true,
      ),
      new x509.Extension(OID_NAME_CONSTRAINTS, true, constraints),
      await x509.SubjectKeyIdentifierExtension.create(keys.publicKey),
    ],
  });
  return { cert, privateKey: keys.privateKey };
}

function permittedDnsOf(cert: x509.X509Certificate): string[] {
  const ext = cert.extensions.find((e) => e.type === OID_NAME_CONSTRAINTS);
  return ext ? parsePermittedDns(new Uint8Array(ext.value)) : [];
}

/** La clé privée correspond-elle bien au certificat ? */
async function keyMatches(cert: x509.X509Certificate, privateKey: CryptoKey): Promise<boolean> {
  const probe = randomBytes(16);
  const sig = await subtle.sign(SIGNING_ALGORITHM, privateKey, probe);
  const pub = await cert.publicKey.export(KEY_ALGORITHM, ['verify']);
  return subtle.verify(SIGNING_ALGORITHM, pub, sig, probe);
}

async function loadExisting(dir: string, keystore: Keystore, now: Date): Promise<LocalCa | null> {
  const certFile = join(dir, 'ca.crt');
  const keyFile = join(dir, 'ca.key.enc');
  if (!existsSync(certFile) || !existsSync(keyFile)) return null;
  try {
    tightenPermissions(keyFile);
    const cert = new x509.X509Certificate(readFileSync(certFile, 'utf8'));
    if (
      cert.notAfter.getTime() <= now.getTime() ||
      cert.notBefore.getTime() > now.getTime() + 864e5
    ) {
      return null;
    }
    const raw = readFileSync(keyFile);
    const sealed = {
      nonce: raw.subarray(0, 12),
      tag: raw.subarray(12, 28),
      ciphertext: raw.subarray(28),
    };
    const pkcs8 = open(keystore.subkey('tls-ca'), sealed, CA_KEY_AAD);
    const privateKey = await importPrivateKey(pkcs8);
    if (!(await keyMatches(cert, privateKey))) return null;
    return {
      cert,
      certPem: cert.toString('pem'),
      privateKey,
      fingerprintSha256: fingerprintOf(cert),
      permittedDns: permittedDnsOf(cert),
      created: false,
    };
  } catch {
    // Fichier corrompu, clé maîtresse différente (restauration) : on repart d'une CA neuve.
    return null;
  }
}

/** Charge la CA du dossier de données ou la crée (à réinstaller alors sur les postes). */
export async function ensureCa(
  dataDir: string,
  keystore: Keystore,
  now: Date,
  hostname: string,
): Promise<LocalCa> {
  const dir = ensureTlsDir(dataDir);
  const existing = await loadExisting(dir, keystore, now);
  if (existing) return existing;

  const { cert, privateKey } = await generateCa(now, hostname);
  const sealed = seal(keystore.subkey('tls-ca'), await exportPkcs8(privateKey), CA_KEY_AAD);
  writePrivateFile(
    join(dir, 'ca.key.enc'),
    Buffer.concat([sealed.nonce, sealed.tag, sealed.ciphertext]),
  );
  writePrivateFile(join(dir, 'ca.crt'), cert.toString('pem'));
  return {
    cert,
    certPem: cert.toString('pem'),
    privateKey,
    fingerprintSha256: fingerprintOf(cert),
    permittedDns: permittedDnsOf(cert),
    created: true,
  };
}

export { dnsPermitted };
