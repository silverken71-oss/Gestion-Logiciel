/**
 * Cycle de vie TLS du serveur : CA locale + certificat serveur (ou certificat fourni par
 * l'administrateur via `--tls-cert/--tls-key`), renouvellement à chaud (`setSecureContext`) quand
 * les adresses changent ou à J-30 (job `cert-check`).
 */
import { readFileSync } from 'node:fs';
import { hostname as osHostname } from 'node:os';
import type { Server } from 'node:tls';
import type { Keystore } from '../crypto/keystore.js';
import { ensureCa, type LocalCa } from './ca.js';
import { caDownloadSite } from './ca-page.js';
import { certificateNames, sameNames, type CertNames } from './lan-addresses.js';
import {
  certifiableNames,
  ensureServerCert,
  RENEW_BEFORE_DAYS,
  type RenewReason,
  type ServerCertificate,
} from './server-cert.js';
import type { StaticSite } from '../http/static.js';

export interface TlsRuntimeOptions {
  dataDir: string;
  keystore: Keystore;
  now: () => Date;
  /** Noms souhaités (défaut : machine réelle) ; fonction pour suivre les changements d'IP. */
  names?: () => CertNames;
  hostname?: string;
  /** Certificat fourni par l'administrateur (aucune CA locale, aucun renouvellement). */
  custom?: { certFile: string; keyFile: string };
}

export interface TlsRuntime {
  readonly kind: 'local-ca' | 'custom';
  /** Empreinte SHA-256 de la CA locale, `null` avec un certificat fourni. */
  caFingerprint(): string | null;
  /** CA locale créée à ce démarrage (donc à installer sur les postes). */
  caCreated(): boolean;
  httpsOptions(): { key: string; cert: string };
  /** Noms souhaités actuellement (garde d'hôte). */
  wantedNames(): CertNames;
  /** Fichiers de téléchargement de la CA. */
  caSite(): StaticSite;
  /** Raison du renouvellement fait au démarrage (`null` : certificat existant conservé). */
  startupRenewal(): RenewReason | null;
  notAfter(): Date;
  /** Branche le serveur HTTPS pour le changement de certificat à chaud. */
  attach(server: Server): void;
  /** Renouvelle si les noms ont changé ou à J-30 ; `null` si rien n'a été fait. */
  refresh(): Promise<{ reason: RenewReason; notAfter: Date; names: CertNames } | null>;
}

const DAY_MS = 86_400_000;

export async function createTlsRuntime(options: TlsRuntimeOptions): Promise<TlsRuntime> {
  const host = options.hostname ?? osHostname();
  const wanted = options.names ?? (() => certificateNames({ hostname: host }));
  let attached: Server | null = null;

  if (options.custom) {
    const files = options.custom;
    const read = () => ({
      cert: readFileSync(files.certFile, 'utf8'),
      key: readFileSync(files.keyFile, 'utf8'),
    });
    const initial = read();
    return {
      kind: 'custom',
      caFingerprint: () => null,
      caCreated: () => false,
      httpsOptions: () => initial,
      wantedNames: wanted,
      caSite: () => () => null,
      startupRenewal: () => null,
      notAfter: () => new Date(8.64e15),
      attach: (server) => void (attached = server),
      // Rechargement du fichier à chaud (renouvellement externe) à chaque contrôle.
      refresh() {
        const next = read();
        if (next.cert !== initial.cert || next.key !== initial.key) {
          attached?.setSecureContext(next);
          Object.assign(initial, next);
        }
        return Promise.resolve(null);
      },
    };
  }

  const ca: LocalCa = await ensureCa(options.dataDir, options.keystore, options.now(), host);
  let current: ServerCertificate = await ensureServerCert(
    options.dataDir,
    ca,
    wanted(),
    options.now(),
    options.keystore,
  );
  const startupRenewal = current.renewed;

  return {
    kind: 'local-ca',
    caFingerprint: () => ca.fingerprintSha256,
    caCreated: () => ca.created,
    httpsOptions: () => ({ key: current.keyPem, cert: current.certPem }),
    wantedNames: wanted,
    caSite: () => caDownloadSite({ pem: ca.certPem, fingerprintSha256: ca.fingerprintSha256 }, '/'),
    startupRenewal: () => startupRenewal,
    notAfter: () => current.notAfter,
    attach: (server) => void (attached = server),
    async refresh() {
      const now = options.now();
      const desired = certifiableNames(wanted(), ca);
      const fresh =
        sameNames(desired, current.names) &&
        current.notAfter.getTime() - now.getTime() > RENEW_BEFORE_DAYS * DAY_MS;
      if (fresh) return null;
      const next = await ensureServerCert(options.dataDir, ca, wanted(), now, options.keystore);
      if (next.renewed === null) return null;
      current = next;
      attached?.setSecureContext({ key: next.keyPem, cert: next.certPem });
      return { reason: next.renewed, notAfter: next.notAfter, names: next.names };
    },
  };
}
