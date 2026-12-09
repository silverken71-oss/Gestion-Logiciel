import { z } from 'zod';
import { isoDateTime } from './common.js';

export const Health = z.object({ status: z.literal('ok') });

export const SystemInfo = z.object({
  version: z.string(),
  lanUrls: z.array(z.string()),
  caFingerprintSha256: z.string().nullable(),
  /** Code de vérification à saisir sur un poste secondaire (RT3-03), dérivé de l'empreinte. */
  caVerificationCode: z.string().nullable(),
  databaseSizeBytes: z.number().int().min(0),
  lastBackupAt: isoDateTime.nullable(),
  lastEmailSentAt: isoDateTime.nullable(),
  lastAuditHmac: z.string().nullable(),
  publicExposureWarning: z.boolean(),
});

export const IntegrityReport = z.object({
  ok: z.boolean(),
  integrityCheck: z.array(z.string()),
  foreignKeyViolations: z.number().int().min(0),
  stockMismatches: z.array(
    z.object({
      lotId: z.number().int(),
      locationId: z.number().int(),
      stored: z.number().int(),
      expected: z.number().int(),
    }),
  ),
});
export type IntegrityReport = z.infer<typeof IntegrityReport>;
