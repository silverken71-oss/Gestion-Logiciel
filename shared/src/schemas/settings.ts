import { z } from 'zod';
import { SMTP_SECURITY } from '../contracts/enums.js';
import { text } from './common.js';

/** Heure locale `HH:MM` (24 h). */
export const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Format HH:MM' });

/** Fuseau IANA reconnu par le moteur JavaScript (ex. `Europe/Paris`). */
export const timezone = text(1, 64).refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat('fr-FR', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  },
  { message: 'Fuseau horaire inconnu' },
);

/** Paliers de péremption (EF-72) : 1 à 4 valeurs distinctes de 1 à 365 jours, triées décroissantes. */
export const expiryTiers = z
  .array(z.number().int().min(1).max(365))
  .min(1)
  .max(4)
  .refine((t) => new Set(t).size === t.length, { message: 'Paliers en double' })
  .transform((t) => [...t].sort((a, b) => b - a));

export const emailAddress = z.email().max(254);

/**
 * Liste blanche des clés de la table `settings` (§3) et schéma de chaque valeur.
 * Toute clé absente de cette table est refusée par le service des réglages.
 */
export const SETTINGS_DEFINITIONS = {
  cabinetName: text(1, 100),
  timezone,
  expiryTiers,
  defaultKitPeriodDays: z.number().int().min(1).max(365),
  sessionIdleMinutes: z.number().int().min(5).max(240),
  recomputeTime: localTime,
  auditRetentionYears: z.number().int().min(1).max(30),
  soundFeedback: z.boolean(),
  offlineEnabled: z.boolean(),
  'email.enabled': z.boolean(),
  'email.host': text(0, 253),
  'email.port': z.number().int().min(1).max(65535),
  'email.security': z.enum(SMTP_SECURITY),
  'email.username': text(0, 254),
  'email.from': z.union([z.literal(''), emailAddress]),
  'email.recipients': z.array(emailAddress).max(5),
  'email.sendTime': localTime,
  'backup.externalDir': text(0, 1024),
  'backup.keep': z.number().int().min(1).max(90),
  'backup.dailyTime': localTime,
  /** Clé publique X25519 des sauvegardes (base64url), posée par l'assistant. */
  'backup.publicKey': z.string().max(200),
  /** Identifiant d'instance (hors ligne, §5.13) ; généré par la migration de seed. */
  'system.instanceId': z.string().regex(/^[0-9a-f]{32}$/),
} as const;

export type SettingKey = keyof typeof SETTINGS_DEFINITIONS;
export type SettingValue<K extends SettingKey> = z.output<(typeof SETTINGS_DEFINITIONS)[K]>;
export const SETTING_KEYS = Object.keys(SETTINGS_DEFINITIONS) as SettingKey[];

/** Valeurs par défaut (identiques à `0002_seed.sql`, vérifié par test). */
export const SETTINGS_DEFAULTS = {
  cabinetName: 'Mon cabinet',
  timezone: 'Europe/Paris',
  expiryTiers: [90, 30, 7],
  defaultKitPeriodDays: 30,
  sessionIdleMinutes: 30,
  recomputeTime: '00:05',
  auditRetentionYears: 3,
  soundFeedback: true,
  offlineEnabled: true,
  'email.enabled': false,
  'email.host': '',
  'email.port': 465,
  'email.security': 'tls',
  'email.username': '',
  'email.from': '',
  'email.recipients': [],
  'email.sendTime': '07:30',
  'backup.externalDir': '',
  'backup.keep': 14,
  'backup.dailyTime': '02:30',
  'backup.publicKey': '',
} as const satisfies Partial<{ [K in SettingKey]: SettingValue<K> }>;

// ---- API GET/PATCH /settings (réglages généraux) ----
export const GeneralSettings = z.object({
  cabinetName: z.string(),
  timezone: z.string(),
  expiryTiers: z.array(z.number().int()),
  defaultKitPeriodDays: z.number().int(),
  sessionIdleMinutes: z.number().int(),
  recomputeTime: z.string(),
  auditRetentionYears: z.number().int(),
  soundFeedback: z.boolean(),
  offlineEnabled: z.boolean(),
});
export type GeneralSettings = z.infer<typeof GeneralSettings>;

export const UpdateGeneralSettingsInput = z
  .strictObject({
    cabinetName: SETTINGS_DEFINITIONS.cabinetName.optional(),
    timezone: SETTINGS_DEFINITIONS.timezone.optional(),
    expiryTiers: SETTINGS_DEFINITIONS.expiryTiers.optional(),
    defaultKitPeriodDays: SETTINGS_DEFINITIONS.defaultKitPeriodDays.optional(),
    sessionIdleMinutes: SETTINGS_DEFINITIONS.sessionIdleMinutes.optional(),
    recomputeTime: SETTINGS_DEFINITIONS.recomputeTime.optional(),
    auditRetentionYears: SETTINGS_DEFINITIONS.auditRetentionYears.optional(),
    soundFeedback: SETTINGS_DEFINITIONS.soundFeedback.optional(),
    offlineEnabled: SETTINGS_DEFINITIONS.offlineEnabled.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });
