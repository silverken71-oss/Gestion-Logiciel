/**
 * Certificat serveur (§5.9) : ECDSA P-256 signé par la CA locale, 397 jours, SAN = noms du cabinet.
 * Régénéré (sans toucher à la CA, donc sans réinstallation sur les postes) quand : absent ou
 * illisible, signé par une autre CA, périmé ou à moins de 30 jours de l'être, ou quand les noms /
 * adresses IP de la machine ont changé.
 */
import { existsSync, readFileSync } from 'node:fs';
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
import { canonicalIp, sameNames, type CertNames } from './lan-addresses.js';

export const SERVER_CERT_VALIDITY_DAYS = 397;
export const RENEW_BEFORE_DAYS = 30;
const DAY_MS = 86_400_000;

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

/** Charge le certificat serveur valide ou en émet un nouveau. */
export async function ensureServerCert(
  dataDir: string,
  ca: LocalCa,
  wanted: CertNames,
  now: Date,
): Promise<ServerCertificate> {
  const names = certifiableNames(wanted, ca);
  const certFile = join(dataDir, 'tls', 'server.crt');
  const keyFile = join(dataDir, 'tls', 'server.key');

  let reason: RenewReason = 'CREATED';
  if (existsSync(certFile) && existsSync(keyFile)) {
    try {
      tightenPermissions(keyFile);
      const cert = new x509.X509Certificate(readFileSync(certFile, 'utf8'));
      const stale = await staleReason(cert, ca, names, now);
      if (stale === null) {
        return {
          certPem: cert.toString('pem'),
          keyPem: readFileSync(keyFile, 'utf8'),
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
  writePrivateFile(keyFile, keyPem);
  writePrivateFile(certFile, cert.toString('pem'));
  return {
    certPem: cert.toString('pem'),
    keyPem,
    names,
    notAfter: cert.notAfter,
    renewed: reason,
  };
}
