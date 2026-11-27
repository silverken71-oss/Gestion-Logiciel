import { z } from 'zod';
import { ROLES } from '../contracts/enums.js';
import { id, isoDateTime, text } from './common.js';

/** Identifiant de connexion : 3 à 64 caractères, lettres, chiffres et `._@-`. */
export const username = z
  .string()
  .normalize('NFC')
  .trim()
  .min(3)
  .max(64)
  .regex(/^[\p{L}\p{N}._@-]+$/u, { message: 'Lettres, chiffres et . _ @ - uniquement' });

export const displayName = text(1, 100);

/**
 * Nouveau mot de passe (§5.2) : 12 à 128 caractères après normalisation NFC, sans règle de
 * composition. Liste de mots de passe courants, identifiant et nom du cabinet : vérifiés côté
 * serveur (WP1). Jamais de `trim` : les espaces font partie du secret.
 */
export const newPassword = z.string().normalize('NFC').min(12).max(128);
/** Mot de passe saisi à la connexion : borné, sans indice sur la politique. */
export const passwordInput = z.string().normalize('NFC').min(1).max(128);

/** Utilisateur exposé par l'API (jamais de hachage, compteur ni verrou). */
export const PublicUser = z.object({
  id,
  username: z.string(),
  displayName: z.string(),
  role: z.enum(ROLES),
});
export type PublicUser = z.infer<typeof PublicUser>;

// ---- Installation (premier démarrage, §5.2) ----
export const SetupStatus = z.object({ needsSetup: z.boolean() });

export const SetupInput = z.strictObject({
  /** Exigé si la requête ne vient pas de la boucle locale (base32, 128 bits). */
  setupToken: z
    .string()
    .trim()
    .max(64)
    .regex(/^[A-Z2-7]+$/)
    .optional(),
  admin: z.strictObject({ username, displayName, password: newPassword }),
  cabinetName: text(1, 100),
  timezone: text(1, 64),
  createDefaultLocations: z.boolean(),
});
export type SetupInput = z.input<typeof SetupInput>;

export const SetupResult = z.object({
  user: PublicUser,
  csrfToken: z.string(),
  /** Code de récupération des sauvegardes (affiché une seule fois). */
  recoveryCode: z.string().regex(/^[A-Z2-7]{5}(-[A-Z2-7]{5}){4}$/),
});

// ---- Authentification ----
export const LoginInput = z.strictObject({
  username: z.string().normalize('NFC').trim().min(1).max(64),
  password: passwordInput,
});

export const LoginResult = z.object({
  user: PublicUser,
  csrfToken: z.string(),
  mustChangePassword: z.boolean(),
});

/** Sous-ensemble non sensible des réglages, lisible par tout compte. */
export const PublicSettings = z.object({
  cabinetName: z.string(),
  timezone: z.string(),
  expiryTiers: z.array(z.number().int()),
  defaultKitPeriodDays: z.number().int(),
  soundFeedback: z.boolean(),
  offlineEnabled: z.boolean(),
});
export type PublicSettings = z.infer<typeof PublicSettings>;

export const MeResult = z.object({
  user: PublicUser.extend({ mustChangePassword: z.boolean(), lastLoginAt: isoDateTime.nullable() }),
  csrfToken: z.string(),
  publicSettings: PublicSettings,
  idleTimeoutSec: z.number().int().min(60),
});

export const ChangePasswordInput = z.strictObject({
  currentPassword: passwordInput,
  newPassword,
});
