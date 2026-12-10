/**
 * État du système (§4.2 `/system/*`) : version, URLs LAN, empreinte CA, taille de base, dernières
 * sauvegarde / e-mail, dernier HMAC d'audit (ancrage externe), contrôles d'intégrité.
 * Les informations réseau et TLS sont fournies par WP10 via `setSystemInfoProvider`.
 */
import { statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import type { AppDeps } from '../../app.js';
import { checkIntegrity } from '../../db/integrity.js';
import type { Actor } from '../../types.js';
import { backupServiceFor } from '../backup/service.js';
import { verificationCode } from '../../tls/verification-code.js';
import { appVersion } from './version.js';

export interface SystemInfoProvider {
  lanUrls?: () => string[];
  caFingerprintSha256?: () => string | null;
  publicExposureWarning?: () => boolean;
}

const providers = new WeakMap<AppDeps, SystemInfoProvider>();

/** Branchement par WP10 (TLS, adresses, exposition publique). */
export function setSystemInfoProvider(deps: AppDeps, provider: SystemInfoProvider): void {
  providers.set(deps, provider);
}

const PRIVATE_V4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/** Repli : adresses IPv4 privées des interfaces, port HTTPS par défaut. */
export function defaultLanUrls(port = Number(process.env.GS_HTTPS_PORT ?? 8443)): string[] {
  const urls: string[] = [];
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4' && !a.internal && PRIVATE_V4.test(a.address)) {
        urls.push(`https://${a.address}:${port}`);
      }
    }
  }
  return urls.sort();
}

function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

export function systemInfo(deps: AppDeps) {
  const p = providers.get(deps) ?? {};
  const dbPath = deps.db.path;
  const lastEmail = deps.read.get<{ t: string | null }>(
    "SELECT MAX(sent_at) AS t FROM email_outbox WHERE status = 'ENVOYE'",
  )?.t;
  const caFingerprint = p.caFingerprintSha256 ? p.caFingerprintSha256() : null;
  return {
    version: appVersion(),
    lanUrls: p.lanUrls ? p.lanUrls() : defaultLanUrls(),
    caFingerprintSha256: caFingerprint,
    caVerificationCode: caFingerprint ? verificationCode(caFingerprint) : null,
    databaseSizeBytes: dbPath === ':memory:' ? 0 : fileSize(dbPath) + fileSize(`${dbPath}-wal`),
    lastBackupAt: backupServiceFor(deps).lastBackupAt(),
    lastEmailSentAt: lastEmail ?? null,
    lastAuditHmac: deps.audit.lastHmac(deps.read),
    publicExposureWarning: p.publicExposureWarning ? p.publicExposureWarning() : false,
  };
}

/** Contrôles d'intégrité ; tout écart est audité (`INTEGRITY_MISMATCH`). Utilisable par le job nocturne. */
export function runIntegrityCheck(deps: AppDeps, actor: Actor | null, ip: string | null = null) {
  const report = checkIntegrity(deps.db);
  if (!report.ok) {
    deps.withTx((tx) =>
      deps.audit.record(tx, actor, {
        action: 'INTEGRITY_MISMATCH',
        ip,
        data: {
          integrityCheck: report.integrityCheck.slice(0, 20),
          foreignKeyViolations: report.foreignKeyViolations,
          stockMismatches: report.stockMismatches.slice(0, 50),
        },
      }),
    );
  }
  return report;
}
