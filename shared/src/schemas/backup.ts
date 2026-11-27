import { z } from 'zod';
import { confirmTrue, isoDateTime, text } from './common.js';
import { passwordInput } from './auth.js';
import { localTime } from './settings.js';

/** Nom de fichier de sauvegarde généré par le serveur uniquement (anti-traversée). */
export const BACKUP_NAME_RE = /^gs-\d{8}-\d{6}(-[a-z]+)?\.gsbak$/;
export const backupName = z.string().max(64).regex(BACKUP_NAME_RE);
export const BackupParams = z.strictObject({ name: backupName });

/** Code de récupération : 25 caractères base32 en 5 groupes (§5.12). */
export const recoveryCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z2-7]{5}(-?[A-Z2-7]{5}){4}$/, { message: 'Format XXXXX-XXXXX-XXXXX-XXXXX-XXXXX' });

export const BackupSettings = z.object({
  externalDir: z.string().nullable(),
  keep: z.number().int(),
  dailyTime: z.string(),
  lastBackupAt: isoDateTime.nullable(),
  lastExternalCopyAt: isoDateTime.nullable(),
});
export const PutBackupSettingsInput = z.strictObject({
  /** Chemin absolu existant, hors répertoire appli (vérifié par le serveur). `null` = aucun. */
  externalDir: text(1, 1024).nullable().optional(),
  keep: z.number().int().min(1).max(90),
  dailyTime: localTime,
});

export const BackupFile = z.object({
  name: z.string(),
  location: z.enum(['local', 'external']),
  sizeBytes: z.number().int().min(0),
  createdAt: isoDateTime,
});
export const BackupList = z.array(BackupFile);
export const BackupCreated = z.object({ name: z.string() });

export const RestoreStaged = z.object({
  stagingId: z.string(),
  createdAt: isoDateTime,
  appVersion: z.string(),
  cabinetName: z.string(),
});
export const RestoreParams = z.strictObject({
  stagingId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
});
export const RestoreApplyInput = z.strictObject({ recoveryCode, confirm: confirmTrue });
export const RestoreApplyResult = z.object({ ok: z.literal(true) });

export const RotateRecoveryCodeInput = z.strictObject({ currentPassword: passwordInput });
export const RotateRecoveryCodeResult = z.object({ recoveryCode: z.string() });
