import { z } from 'zod';
import { SMTP_SECURITY } from '../contracts/enums.js';
import { isoDateTime, text } from './common.js';
import { emailAddress, localTime } from './settings.js';

/** GET /settings/email : jamais le mot de passe, seulement `hasPassword`. */
export const EmailSettings = z.object({
  enabled: z.boolean(),
  host: z.string(),
  port: z.number().int(),
  security: z.enum(SMTP_SECURITY),
  username: z.string(),
  hasPassword: z.boolean(),
  from: z.string(),
  recipients: z.array(z.string()),
  sendTime: z.string(),
  /** Dernier envoi réussi et dernière erreur nettoyée (EF-77). */
  lastSentAt: isoDateTime.nullable(),
  lastError: z.string().nullable(),
});

/** Nom d'hôte DNS ou adresse IP (aucune URL, aucun espace). */
const host = z
  .string()
  .trim()
  .max(253)
  .regex(/^[A-Za-z0-9.-]+$|^\[?[0-9A-Fa-f:.]+\]?$/, { message: 'Hôte invalide' });

/**
 * PUT /settings/email : `password` absent = inchangé, `null` = effacé.
 * Activer exige hôte, expéditeur et au moins un destinataire.
 */
export const PutEmailSettingsInput = z
  .strictObject({
    enabled: z.boolean(),
    host: z.union([z.literal(''), host]),
    port: z.number().int().min(1).max(65535),
    security: z.enum(SMTP_SECURITY),
    username: text(0, 254).optional(),
    password: z.string().max(256).nullable().optional(),
    from: z.union([z.literal(''), emailAddress]),
    recipients: z.array(emailAddress).max(5),
    sendTime: localTime,
  })
  .refine((v) => !v.enabled || (v.host !== '' && v.from !== '' && v.recipients.length > 0), {
    message: 'Hôte, expéditeur et destinataire requis pour activer l’envoi',
    path: ['enabled'],
  });

export const EmailTestInput = z.strictObject({ to: emailAddress.optional() });
export const EmailTestResult = z.object({ ok: z.boolean(), message: z.string() });
