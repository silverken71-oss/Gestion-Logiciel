import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// Certificats produits par le code du serveur lui-même (CA locale + certificat serveur).
import { Keystore } from '../../server/src/crypto/keystore.js';
import { ensureCa, type LocalCa } from '../../server/src/tls/ca.js';
import { certificateNames } from '../../server/src/tls/lan-addresses.js';
import { ensureServerCert } from '../../server/src/tls/server-cert.js';
import {
  CERT_ACCEPT,
  CERT_DEFAULT,
  CERT_REJECT,
  decideCertificate,
  groupFingerprint,
  parseCaPem,
  sameFingerprint,
  verifyServerCertificate,
} from '../src/pinning.js';

const NOW = new Date('2026-06-01T10:00:00Z');
const dirs: string[] = [];
let ca: LocalCa;
let leafPem: string;
let otherCa: LocalCa;
let otherLeafPem: string;

async function cabinet(hostname: string): Promise<{ ca: LocalCa; leaf: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'gs-bureau-tls-'));
  dirs.push(dir);
  const keystore = Keystore.random();
  const localCa = await ensureCa(dir, keystore, NOW, hostname);
  const names = certificateNames({
    hostname,
    interfaces: { eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }] as never[] },
  });
  const cert = await ensureServerCert(dir, localCa, names, NOW, keystore);
  return { ca: localCa, leaf: cert.certPem };
}

beforeAll(async () => {
  ({ ca, leaf: leafPem } = await cabinet('PC-ACCUEIL'));
  ({ ca: otherCa, leaf: otherLeafPem } = await cabinet('PC-ACCUEIL'));
});
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('CA du cabinet (/ca.crt)', () => {
  it('accepte la CA locale et calcule l’empreinte affichée dans l’écran Système', () => {
    const r = parseCaPem(ca.certPem, NOW);
    expect(r.ok && r.fingerprint).toBe(ca.fingerprintSha256);
  });

  it('refuse un certificat serveur (pas une CA), plusieurs certificats ou du texte', () => {
    expect(parseCaPem(leafPem, NOW).ok).toBe(false);
    expect(parseCaPem(ca.certPem + otherCa.certPem, NOW).ok).toBe(false);
    expect(parseCaPem('<html>portail captif</html>', NOW).ok).toBe(false);
    expect(parseCaPem('x'.repeat(20_000), NOW).ok).toBe(false);
  });

  it('refuse une CA expirée', () => {
    expect(parseCaPem(ca.certPem, new Date('2040-01-01T00:00:00Z')).ok).toBe(false);
  });

  it('compare les empreintes sans tenir compte de la présentation', () => {
    const fp = ca.fingerprintSha256;
    expect(sameFingerprint(fp, fp.replace(/:/g, ' ').toLowerCase())).toBe(true);
    expect(sameFingerprint(fp, otherCa.fingerprintSha256)).toBe(false);
    expect(sameFingerprint('', '')).toBe(false);
    expect(groupFingerprint(fp)).toHaveLength(8);
  });
});

describe('vérification du certificat serveur avec la CA épinglée', () => {
  it('accepte le certificat du poste principal pour ses noms et son IP', () => {
    for (const host of ['pc-accueil', 'pc-accueil.local', 'localhost', '192.168.1.20']) {
      expect(verifyServerCertificate(leafPem, ca.certPem, host, NOW)).toBe(true);
    }
  });

  it('refuse un autre nom, une autre IP, une autre CA, une date hors validité', () => {
    expect(verifyServerCertificate(leafPem, ca.certPem, 'autre-pc', NOW)).toBe(false);
    expect(verifyServerCertificate(leafPem, ca.certPem, '192.168.1.21', NOW)).toBe(false);
    expect(verifyServerCertificate(otherLeafPem, ca.certPem, 'pc-accueil', NOW)).toBe(false);
    expect(verifyServerCertificate(leafPem, otherCa.certPem, 'pc-accueil', NOW)).toBe(false);
    expect(
      verifyServerCertificate(leafPem, ca.certPem, 'pc-accueil', new Date('2028-01-01T00:00:00Z')),
    ).toBe(false);
  });

  it('refuse la CA elle-même présentée comme certificat serveur, et un PEM illisible', () => {
    expect(verifyServerCertificate(ca.certPem, ca.certPem, 'pc-accueil', NOW)).toBe(false);
    expect(verifyServerCertificate('pas un certificat', ca.certPem, 'pc-accueil', NOW)).toBe(false);
  });

  it('setCertificateVerifyProc : épinglage limité à l’hôte du poste principal', () => {
    const pin = { host: 'pc-accueil.local', caPem: ca.certPem };
    expect(decideCertificate('pc-accueil.local', leafPem, pin, NOW)).toBe(CERT_ACCEPT);
    expect(decideCertificate('PC-ACCUEIL.local', leafPem, pin, NOW)).toBe(CERT_ACCEPT);
    expect(decideCertificate('pc-accueil.local', otherLeafPem, pin, NOW)).toBe(CERT_REJECT);
    // Tout autre hôte : vérification normale de Chromium (jamais acceptée d'office).
    expect(decideCertificate('example.org', otherLeafPem, pin, NOW)).toBe(CERT_DEFAULT);
    expect(decideCertificate('pc-accueil.local', leafPem, null, NOW)).toBe(CERT_DEFAULT);
  });
});
