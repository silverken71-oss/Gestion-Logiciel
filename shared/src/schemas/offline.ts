import { z } from 'zod';
import { LOCATION_TYPES } from '../contracts/enums.js';
import { id, isoDate, isoDateTime } from './common.js';

/**
 * Instantané lecture seule pour la consultation hors ligne (§7.1, §5.13).
 * Contenu minimal : ni utilisateur (hors nom affiché courant), ni audit, ni note, ni secret.
 */
export const OFFLINE_SCHEMA_VERSION = 1;

export const OfflineSnapshot = z.object({
  schemaVersion: z.literal(OFFLINE_SCHEMA_VERSION),
  instanceId: z.string(),
  generatedAt: isoDateTime,
  cabinetName: z.string(),
  timezone: z.string(),
  expiryTiers: z.array(z.number().int()),
  kitDefaults: z.object({ defaultKitPeriodDays: z.number().int() }),
  products: z.array(
    z.object({
      id,
      name: z.string(),
      categoryName: z.string(),
      stockUnit: z.string(),
      lowThreshold: z.number().int(),
      targetQty: z.number().int(),
      tracksLot: z.boolean(),
      expiryRequired: z.boolean(),
      coldChain: z.boolean(),
      narcotic: z.boolean(),
      sample: z.boolean(),
      hadStock: z.boolean(),
    }),
  ),
  barcodes: z.array(z.object({ productId: id, normalized: z.string() })),
  locations: z.array(
    z.object({
      id,
      name: z.string(),
      type: z.enum(LOCATION_TYPES),
      checkPeriodDays: z.number().int().nullable(),
      lastCheckAt: isoDateTime.nullable(),
    }),
  ),
  lots: z.array(
    z.object({ id, productId: id, lotNumber: z.string(), expiryDate: isoDate.nullable() }),
  ),
  stockLines: z.array(z.object({ lotId: id, locationId: id, quantity: z.number().int().min(1) })),
  kitItems: z.array(z.object({ locationId: id, productId: id, targetQty: z.number().int() })),
});
export type OfflineSnapshot = z.infer<typeof OfflineSnapshot>;
