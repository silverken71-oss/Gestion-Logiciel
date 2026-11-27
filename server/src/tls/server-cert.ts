/**
 * Certificat serveur (§5.9) : ECDSA P-256 signé par la CA locale, 397 jours, SAN = noms du cabinet.
 * Régénéré (sans toucher à la CA, donc sans réinstallation sur les postes) quand : absent ou
 * illisible, signé par une autre CA, périmé ou à moins de 30 jours de l'être, ou quand les noms /
 * adresses IP de la machine ont changé.
 *
 * Clé privée chiffrée au repos (RT2-03) : `tls/server.key.enc` = nonce ‖ tag ‖ PKCS#8 scellé
 * AES-256-GCM par la sous-clé HKDF `tls-server` (comme `ca.key.enc`), fichier 0600 ; déchiffrée en
 * mémoire au démarrage uniquement. Un ancien `server.key` en clair est scellé puis supprimé.
 */
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import './reflect-shim.js';
import * as x509 from '@peculiar/x509';
import {
  dnsPermitted,
  exportPkcs8,
  generateKeyPair,
  randomSerial,
  SIGNING_ALGORITHM,
  tightenPermissions,
  toPem,
  writePrivateFile,
  type LocalCa,
} from './ca.js';
import { open, seal } from '../crypto/aead.js';
import type { Keystore } from '../crypto/keystore.js';
import { canonicalIp, sameNames, type CertNames } from './lan-addresses.js';

export const SERVER_CERT_VALIDITY_DAYS = 397;
export const RENEW_BEFORE_DAYS = 30;
const DAY_MS = 86_400_000;
const SERVER_KEY_AAD = 'tls-server';
export const SERVER_KEY_FILE = 'server.key.enc';
const LEGACY_KEY_FILE = 'server.key';

export type RenewReason = 'CREATED' | 'EXPIRING' | 'NAMES_CHANGED' | 'INVALID' | 'CA_CHANGED';

export interface ServerCertificate {
  certPem: string;
  keyPem: string;
  names: CertNames;
  notAfter: Date;
  /** Raison de la (re)génération, `null` si le certificat existant est conservé. */
  renewed: RenewReason | null;
}

/** Noms que la CA a le droit de certifier (le nom du PC peut avoir changé depuis sa création). */
export function certifiableNames(names: CertNames, ca: Pick<LocalCa, 'permittedDns'>): CertNames {
  return {
    dns: names.dns.filter((d) => dnsPermitted(ca.permittedDns, d)),
    ips: names.ips,
  };
}

function namesOf(cert: x509.X509Certificate): CertNames | null {
  const san = cert.getExtension(x509.SubjectAlternativeNameExtension);
  if (!san) return null;
  const dns: string[] = [];
  const ips: string[] = [];
  for (const item of san.names.items) {
    if (item.type === 'dns') dns.push(item.value.toLowerCase());
    else if (item.type === 'ip') ips.push(canonicalIp(item.value));
  }
  return { dns: dns.sort(), ips: ips.sort() };
}

async function issue(
  ca: LocalCa,
  names: CertNames,
  now: Date,
): Promise<{ cert: x509.X509Certificate; keyPem: string }> {
  const keys = await generateKeyPair();
  const notAfter = new Date(now.getTime() + SERVER_CERT_VALIDITY_DAYS * DAY_MS);
  const cert = await x509.X509CertificateGenerator.create({
    serialNumber: randomSerial(),
    subject: `CN=${names.dns.find((d) => !d.includes('.') && d !== 'localhost') ?? 'localhost'}`,
    issuer: ca.cert.subject,
    notBefore: new Date(now.getTime() - 5 * 60_000),
    notAfter,
    publicKey: keys.publicKey,
    signingKey: ca.privateKey,
    signingAlgorithm: SIGNING_ALGORITHM,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
      new x509.SubjectAlternativeNameExtension([
        ...names.dns.map((value) => ({ type: 'dns' as const, value })),
        ...names.ips.map((value) => ({ type: 'ip' as const, value })),
      ]),
      await x509.SubjectKeyIdentifierExtension.create(keys.publicKey),
      await x509.AuthorityKeyIdentifierExtension.create(ca.cert.publicKey),
    ],
  });
  return { cert, keyPem: toPem('PRIVATE KEY', await exportPkcs8(keys.privateKey)) };
}

/** Raison pour laquelle le certificat existant ne convient plus, `null` s'il est bon. */
async function staleReason(
  cert: x509.X509Certificate,
  ca: LocalCa,
  names: CertNames,
  now: Date,
): Promise<RenewReason | null> {
  if (!(await cert.verify({ publicKey: ca.cert.publicKey, signatureOnly: true }))) {
    return 'CA_CHANGED';
  }
  if (cert.notBefore.getTime() > now.getTime() + DAY_MS) return 'INVALID';
  if (cert.notAfter.getTime() - now.getTime() < RENEW_BEFORE_DAYS * DAY_MS) return 'EXPIRING';
  const current = namesOf(cert);
  return current && sameNames(current, names) ? null : 'NAMES_CHANGED';
}

function sealKey(keystore: Keystore, keyFile: string, keyPem: string): void {
  const sealed = seal(keystore.subkey('tls-server'), Buffer.from(keyPem, 'utf8'), SERVER_KEY_AAD);
  writePrivateFile(keyFile, Buffer.concat([sealed.nonce, sealed.tag, sealed.ciphertext]));
}

function unsealKey(keystore: Keystore, keyFile: string): string {
  const raw = readFileSync(keyFile);
  const sealed = {
    nonce: raw.subarray(0, 12),
    tag: raw.subarray(12, 28),
    ciphertext: raw.subarray(28),
  };
  return open(keystore.subkey('tls-server'), sealed, SERVER_KEY_AAD).toString('utf8');
}

/** Ancien `server.key` en clair : scellé dans `server.key.enc`, puis supprimé. */
function migrateLegacyKey(keystore: Keystore, dir: string, keyFile: string): void {
  const legacy = join(dir, LEGACY_KEY_FILE);
  if (!existsSync(legacy)) return;
  if (!existsSync(keyFile)) sealKey(keystore, keyFile, readFileSync(legacy, 'utf8'));
  rmSync(legacy, { force: true });
}

/** Charge le certificat serveur valide ou en émet un nouveau. */
export async function ensureServerCert(
  dataDir: string,
  ca: LocalCa,
  wanted: CertNames,
  now: Date,
  keystore: Keystore,
): Promise<ServerCertificate> {
  const names = certifiableNames(wanted, ca);
  const dir = join(dataDir, 'tls');
  const certFile = join(dir, 'server.crt');
  const keyFile = join(dir, SERVER_KEY_FILE);

  let reason: RenewReason = 'CREATED';
  try {
    migrateLegacyKey(keystore, dir, keyFile);
  } catch {
    // Ancienne clé illisible : un nouveau certificat est émis ci-dessous.
  }
  if (existsSync(certFile) && existsSync(keyFile)) {
    try {
      tightenPermissions(keyFile);
      const cert = new x509.X509Certificate(readFileSync(certFile, 'utf8'));
      // Clé maîtresse différente (restauration), fichier altéré, clé ne correspondant pas : refus.
      const keyPem = unsealKey(keystore, keyFile);
      if (!new X509Certificate(cert.toString('pem')).checkPrivateKey(createPrivateKey(keyPem))) {
        throw new Error('Clé privée sans rapport avec le certificat');
      }
      const stale = await staleReason(cert, ca, names, now);
      if (stale === null) {
        return {
          certPem: cert.toString('pem'),
          keyPem,
          names,
          notAfter: cert.notAfter,
          renewed: null,
        };
      }
      reason = stale;
    } catch {
      reason = 'INVALID';
    }
  }

  const { cert, keyPem } = await issue(ca, names, now);
  sealKey(keystore, keyFile, keyPem);
  writePrivateFile(certFile, cert.toString('pem'));
  return {
    certPem: cert.toString('pem'),
    keyPem,
    names,
    notAfter: cert.notAfter,
    renewed: reason,
  };
}
