import { z } from 'zod';
import { ROLES } from '../contracts/enums.js';
import { confirmTrue, id, isoDateTime } from './common.js';
import { displayName, newPassword, username } from './auth.js';

/** Fiche utilisateur pour l'administration (sans hachage). */
export const UserSummary = z.object({
  id,
  username: z.string(),
  displayName: z.string(),
  role: z.enum(ROLES),
  isActive: z.boolean(),
  isAnonymized: z.boolean(),
  mustChangePassword: z.boolean(),
  lockedUntil: isoDateTime.nullable(),
  lastLoginAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
});
export type UserSummary = z.infer<typeof UserSummary>;
export const UserList = z.array(UserSummary);

export const CreateUserInput = z.strictObject({
  username,
  displayName,
  role: z.enum(ROLES),
  temporaryPassword: newPassword,
});

export const UpdateUserInput = z
  .strictObject({
    displayName: displayName.optional(),
    role: z.enum(ROLES).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });

export const ResetPasswordInput = z.strictObject({ temporaryPassword: newPassword });
export const AnonymizeInput = z.strictObject({ confirm: confirmTrue });

/** Export RGPD des données personnelles d'un compte (§6.2 des besoins). */
export const UserExport = z.object({
  user: UserSummary,
  generatedAt: isoDateTime,
  sessions: z.array(z.object({ createdAt: isoDateTime, lastSeenAt: isoDateTime, ip: z.string() })),
  auditEntries: z.array(
    z.object({ ts: isoDateTime, action: z.string(), ip: z.string().nullable() }),
  ),
  movementsCount: z.number().int().min(0),
});
