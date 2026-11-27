/**
 * Les contraintes de noms sont appliquées par OpenSSL lors d'une vraie poignée de main TLS :
 * un certificat signé par la CA pour un site Internet (ou une IP publique) est refusé.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:tls';
import '../../src/tls/reflect-shim.js';
import * as x509 from '@peculiar/x509';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Keystore } from '../../src/crypto/keystore.js';
import {
  ensureCa,
  exportPkcs8,
  generateKeyPair,
  randomSerial,
  SIGNING_ALGORITHM,
  toPem,
  type LocalCa,
} from '../../src/tls/ca.js';
import { certificateNames } from '../../src/tls/lan-addresses.js';
import { ensureServerCert } from '../../src/tls/server-cert.js';

const NOW = new Date();
let dir: string;
let ca: LocalCa;
const servers: Server[] = [];

async function leaf(san: x509.JsonGeneralNames): Promise<{ cert: string; key: string }> {
  const keys = await generateKeyPair();
  const cert = await x509.X509CertificateGenerator.create({
    serialNumber: randomSerial(),
    subject: 'CN=test',
    issuer: ca.cert.subject,
    notBefore: new Date(NOW.getTime() - 60_000),
    notAfter: new Date(NOW.getTime() + 86_400_000),
    publicKey: keys.publicKey,
    signingKey: ca.privateKey,
    signingAlgorithm: SIGNING_ALGORITHM,
    extensions: [
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
      new x509.SubjectAlternativeNameExtension(san),
    ],
  });
  return {
    cert: cert.toString('pem'),
    key: toPem('PRIVATE KEY', await exportPkcs8(keys.privateKey)),
  };
}

async function listen(c: { cert: string; key: string }): Promise<number> {
  const server = createServer({ cert: c.cert, key: c.key }, (_req, res) => res.end('ok'));
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return (server.address() as AddressInfo).port;
}

function handshake(port: number, servername: string): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port, servername, ca: ca.certPem }, () => {
      const err = socket.authorizationError;
      socket.destroy();
      resolve(socket.authorized ? null : String(err));
    });
    socket.on('error', (e) => resolve(e.message));
  });
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'gs-nc-'));
  ca = await ensureCa(dir, Keystore.random(), NOW, 'cabinet-pc');
});
afterAll(() => {
  for (const s of servers) s.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('NameConstraints appliquées par OpenSSL', () => {
  it('accepte le certificat serveur du cabinet (localhost, 127.0.0.1)', async () => {
    const s = await ensureServerCert(
      dir,
      ca,
      certificateNames({ hostname: 'cabinet-pc' }),
      NOW,
      Keystore.random(),
    );
    const port = await listen({ cert: s.certPem, key: s.keyPem });
    expect(await handshake(port, 'localhost')).toBeNull();
    expect(await handshake(port, 'cabinet-pc.local')).toBeNull();
  });

  it('refuse un certificat signé par la CA pour un site Internet', async () => {
    const port = await listen(await leaf([{ type: 'dns', value: 'banque.example.com' }]));
    expect(await handshake(port, 'banque.example.com')).not.toBeNull();
  });

  it('refuse une adresse IP publique', async () => {
    const port = await listen(await leaf([{ type: 'ip', value: '8.8.8.8' }]));
    expect(await handshake(port, '8.8.8.8')).not.toBeNull();
  });

  it('accepte une IP privée du cabinet quelle que soit la machine', async () => {
    const port = await listen(await leaf([{ type: 'ip', value: '192.168.50.3' }]));
    expect(await handshake(port, '192.168.50.3')).toBeNull();
  });
});
