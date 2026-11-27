import { X509Certificate } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Keystore } from '../../src/crypto/keystore.js';
import { ensureCa, permittedDnsFor } from '../../src/tls/ca.js';
import { certificateNames } from '../../src/tls/lan-addresses.js';
import { encodeNameConstraints, parsePermittedDns } from '../../src/tls/name-constraints.js';
import { ensureServerCert } from '../../src/tls/server-cert.js';

let dir: string;
const keystore = Keystore.random();
const NOW = new Date('2026-06-01T10:00:00Z');
const DAY = 864e5;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gs-tls-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function ifaces(address: string): NodeJS.Dict<never[]> {
  return { eth0: [{ address, family: 'IPv4', internal: false }] as never[] };
}

describe('CA locale', () => {
  it('est générée une fois puis rechargée à l’identique', async () => {
    const a = await ensureCa(dir, keystore, NOW, 'Cabinet-PC');
    expect(a.created).toBe(true);
    const b = await ensureCa(dir, keystore, NOW, 'Cabinet-PC');
    expect(b.created).toBe(false);
    expect(b.fingerprintSha256).toBe(a.fingerprintSha256);
    expect(a.fingerprintSha256).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });

  it('porte une extension NameConstraints critique limitée au cabinet', async () => {
    const ca = await ensureCa(dir, keystore, NOW, 'Cabinet-PC');
    const ext = ca.cert.extensions.find((e) => e.type === '2.5.29.30');
    expect(ext?.critical).toBe(true);
    expect(parsePermittedDns(new Uint8Array(ext!.value)).sort()).toEqual(
      ['cabinet-pc', 'local', 'localhost'].sort(),
    );
    expect(ca.cert.notAfter.getUTCFullYear() - NOW.getUTCFullYear()).toBe(10);
    expect(new X509Certificate(ca.certPem).publicKey.asymmetricKeyDetails?.namedCurve).toBe(
      'prime256v1',
    );
  });

  it('protège la clé privée : chiffrée, droits 0600', async () => {
    await ensureCa(dir, keystore, NOW, 'pc');
    const keyFile = join(dir, 'tls', 'ca.key.enc');
    expect(readFileSync(keyFile).includes(Buffer.from('PRIVATE KEY'))).toBe(false);
    if (process.platform !== 'win32') {
      expect(statSync(keyFile).mode & 0o777).toBe(0o600);
      expect(statSync(join(dir, 'tls')).mode & 0o777).toBe(0o700);
    }
  });

  it('se régénère si la clé est illisible (autre clé maîtresse)', async () => {
    const a = await ensureCa(dir, keystore, NOW, 'pc');
    const b = await ensureCa(dir, Keystore.random(), NOW, 'pc');
    expect(b.created).toBe(true);
    expect(b.fingerprintSha256).not.toBe(a.fingerprintSha256);
  });

  it('encode et relit les contraintes DNS, refuse une plage invalide', () => {
    const der = encodeNameConstraints({ dns: ['a', 'local'], cidrs: ['10.0.0.0/8', 'fc00::/7'] });
    expect(parsePermittedDns(der)).toEqual(['a', 'local']);
    expect(() => encodeNameConstraints({ dns: [], cidrs: ['10.0.0.0/33'] })).toThrow();
    expect(permittedDnsFor('Mon PC')).toEqual(['local', 'localhost']);
  });
});

describe('certificat serveur', () => {
  const names = certificateNames({
    hostname: 'Cabinet-PC',
    interfaces: ifaces('192.168.1.20'),
  });

  it('couvre noms et IP du cabinet, 397 jours, signé par la CA', async () => {
    const ca = await ensureCa(dir, keystore, NOW, 'cabinet-pc');
    const s = await ensureServerCert(dir, ca, names, NOW, keystore);
    expect(s.renewed).toBe('CREATED');
    const c = new X509Certificate(s.certPem);
    expect(c.subjectAltName).toContain('DNS:cabinet-pc.local');
    expect(c.subjectAltName).toContain('IP Address:192.168.1.20');
    const caCert = new X509Certificate(ca.certPem);
    expect(c.checkIssued(caCert)).toBe(true);
    expect(c.verify(caCert.publicKey)).toBe(true);
    const days = (s.notAfter.getTime() - NOW.getTime()) / DAY;
    expect(days).toBeGreaterThan(396);
    expect(days).toBeLessThan(398);
  });

  it('est conservé tant que rien ne change, renouvelé quand les IP changent', async () => {
    const ca = await ensureCa(dir, keystore, NOW, 'cabinet-pc');
    const first = await ensureServerCert(dir, ca, names, NOW, keystore);
    const same = await ensureServerCert(dir, ca, names, NOW, keystore);
    expect(same.renewed).toBeNull();
    expect(same.certPem).toBe(first.certPem);
    const moved = certificateNames({ hostname: 'Cabinet-PC', interfaces: ifaces('10.0.0.7') });
    const next = await ensureServerCert(dir, ca, moved, NOW, keystore);
    expect(next.renewed).toBe('NAMES_CHANGED');
    expect(new X509Certificate(next.certPem).subjectAltName).toContain('10.0.0.7');
    // La CA n'a pas changé : aucun besoin de la réinstaller sur les postes.
    expect((await ensureCa(dir, keystore, NOW, 'cabinet-pc')).created).toBe(false);
  });

  it('est renouvelé à moins de 30 jours de l’expiration', async () => {
    const ca = await ensureCa(dir, keystore, NOW, 'cabinet-pc');
    await ensureServerCert(dir, ca, names, NOW, keystore);
    expect(
      (await ensureServerCert(dir, ca, names, new Date(NOW.getTime() + 360 * DAY), keystore))
        .renewed,
    ).toBeNull();
    expect(
      (await ensureServerCert(dir, ca, names, new Date(NOW.getTime() + 380 * DAY), keystore))
        .renewed,
    ).toBe('EXPIRING');
  });

  it('est régénéré s’il est illisible ou signé par une autre CA', async () => {
    const ca = await ensureCa(dir, keystore, NOW, 'cabinet-pc');
    await ensureServerCert(dir, ca, names, NOW, keystore);
    writeFileSync(join(dir, 'tls', 'server.crt'), 'n’importe quoi');
    expect((await ensureServerCert(dir, ca, names, NOW, keystore)).renewed).toBe('INVALID');
    const other = await ensureCa(mkdtempSync(join(tmpdir(), 'gs-tls2-')), keystore, NOW, 'x');
    expect((await ensureServerCert(dir, other, names, NOW, keystore)).renewed).toBe('CA_CHANGED');
  });

  it('RT2-03 : clé privée chiffrée au repos, illisible sans la clé maîtresse', async () => {
    const ca = await ensureCa(dir, keystore, NOW, 'cabinet-pc');
    const s = await ensureServerCert(dir, ca, names, NOW, keystore);
    const keyFile = join(dir, 'tls', 'server.key.enc');
    const raw = readFileSync(keyFile);
    expect(raw.toString('latin1')).not.toContain('PRIVATE KEY');
    expect(existsSync(join(dir, 'tls', 'server.key'))).toBe(false);
    if (process.platform !== 'win32') expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    // Rechargée et déchiffrée en mémoire à l'identique.
    const again = await ensureServerCert(dir, ca, names, NOW, keystore);
    expect(again.renewed).toBeNull();
    expect(again.keyPem).toBe(s.keyPem);
    expect(again.keyPem).toContain('-----BEGIN PRIVATE KEY-----');
    // Autre clé maîtresse (copie du seul dossier tls/) : rien de déchiffrable → nouveau certificat.
    const other = await ensureServerCert(dir, ca, names, NOW, Keystore.random());
    expect(other.renewed).toBe('INVALID');
    expect(other.keyPem).not.toBe(s.keyPem);
  });

  it('RT2-03 : un ancien server.key en clair est scellé puis supprimé', async () => {
    const ca = await ensureCa(dir, keystore, NOW, 'cabinet-pc');
    const s = await ensureServerCert(dir, ca, names, NOW, keystore);
    rmSync(join(dir, 'tls', 'server.key.enc'));
    writeFileSync(join(dir, 'tls', 'server.key'), s.keyPem, { mode: 0o600 });
    const migrated = await ensureServerCert(dir, ca, names, NOW, keystore);
    expect(migrated.renewed).toBeNull();
    expect(migrated.keyPem).toBe(s.keyPem);
    expect(existsSync(join(dir, 'tls', 'server.key'))).toBe(false);
    expect(existsSync(join(dir, 'tls', 'server.key.enc'))).toBe(true);
  });

  it('ne certifie pas un nom que la CA n’a pas le droit de porter', async () => {
    const ca = await ensureCa(dir, keystore, NOW, 'ancien-nom');
    const s = await ensureServerCert(dir, ca, names, NOW, keystore);
    expect(s.names.dns).not.toContain('cabinet-pc');
    expect(s.names.dns).toContain('cabinet-pc.local');
  });
});
