import { z } from 'zod';
import { KIT_CHECK_RESULTS } from '../contracts/enums.js';
import { id, isoDate, isoDateTime, note, UserRef } from './common.js';

/** Contenu attendu d'une trousse (EF-60). */
export const KitItem = z.object({
  productId: id,
  productName: z.string(),
  targetQty: z.number().int().min(1),
});
export const KitItemList = z.array(KitItem);

/** Remplacement complet (audité avant/après). */
export const PutKitItemsInput = z.strictObject({
  items: z
    .array(z.strictObject({ productId: id, targetQty: z.number().int().min(1).max(10_000) }))
    .max(500)
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, {
      message: 'Produit en double',
    }),
});

/** Préparation du contrôle : attendu vs présent, péremption la plus proche (EF-61). */
export const KitCheckPreparation = z.object({
  locationId: id,
  lastCheckAt: isoDateTime.nullable(),
  lines: z.array(
    z.object({
      productId: id,
      productName: z.string(),
      expectedQty: z.number().int().min(0),
      presentQty: z.number().int().min(0),
      nearestExpiry: isoDate.nullable(),
      hasExpired: z.boolean(),
    }),
  ),
});

export const CreateKitCheckInput = z.strictObject({
  lines: z
    .array(z.strictObject({ productId: id, presentQty: z.number().int().min(0).max(10_000) }))
    .max(500),
  note: note.optional(),
});

export const KitCheck = z.object({
  id,
  locationId: id,
  user: UserRef,
  checkedAt: isoDateTime,
  result: z.enum(KIT_CHECK_RESULTS),
  note: z.string().nullable(),
  lines: z.array(
    z.object({
      productId: id,
      productName: z.string(),
      expectedQty: z.number().int().min(0),
      presentQty: z.number().int().min(0),
      nearestExpiry: isoDate.nullable(),
      conforming: z.boolean(),
    }),
  ),
});
export const KitCheckList = z.array(KitCheck.omit({ lines: true }));
