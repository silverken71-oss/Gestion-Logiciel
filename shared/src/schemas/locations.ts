import { z } from 'zod';
import { KIT_LOCATION_TYPES, LOCATION_TYPES } from '../contracts/enums.js';
import { id, isoDateTime, queryBool, text } from './common.js';

const kitTypes = new Set<string>(KIT_LOCATION_TYPES);

export const Location = z.object({
  id,
  name: z.string(),
  type: z.enum(LOCATION_TYPES),
  checkPeriodDays: z.number().int().nullable(),
  isArchived: z.boolean(),
  /** Date du dernier contrôle de trousse, s'il y en a un. */
  lastCheckAt: isoDateTime.nullable(),
  /** Jours de retard du contrôle (0 si à jour ; null si non concerné). */
  checkOverdueDays: z.number().int().nullable(),
});
export type Location = z.infer<typeof Location>;
export const LocationList = z.array(Location);

export const LocationListQuery = z.strictObject({ includeArchived: queryBool.optional() });

const checkPeriodDays = z.number().int().min(1).max(365);

export const CreateLocationInput = z
  .strictObject({
    name: text(1, 60),
    type: z.enum(LOCATION_TYPES),
    checkPeriodDays: checkPeriodDays.nullable().optional(),
  })
  .refine((v) => v.checkPeriodDays == null || kitTypes.has(v.type), {
    message: 'Périodicité réservée aux trousses',
    path: ['checkPeriodDays'],
  });

/** La cohérence type/périodicité après fusion avec l'existant est vérifiée par le service. */
export const UpdateLocationInput = z
  .strictObject({
    name: text(1, 60).optional(),
    type: z.enum(LOCATION_TYPES).optional(),
    checkPeriodDays: checkPeriodDays.nullable().optional(),
    isArchived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });
