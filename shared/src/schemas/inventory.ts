import { z } from 'zod';
import { INVENTORY_STATUSES } from '../contracts/enums.js';
import { paged, paginationQuery } from '../contracts/pagination.js';
import { confirmTrue, id, isoDate, isoDateTime, UserRef } from './common.js';
import { lotNumber } from './stock.js';

export const CreateInventoryInput = z.strictObject({ locationId: id.nullable() });

export const InventorySummary = z.object({
  id,
  location: z.object({ id, name: z.string() }).nullable(),
  status: z.enum(INVENTORY_STATUSES),
  zeroUncounted: z.boolean(),
  startedBy: UserRef,
  startedAt: isoDateTime,
  closedBy: UserRef.nullable(),
  closedAt: isoDateTime.nullable(),
  countedLines: z.number().int().min(0),
});
export const InventoryListQuery = z.strictObject({
  status: z.enum(INVENTORY_STATUSES).optional(),
  ...paginationQuery,
});
export const InventoryList = paged(InventorySummary);

/** Ligne d'écart (EF-41) : théorique = stock courant ; écart = compté − théorique. */
export const InventoryLine = z.object({
  lotId: id,
  productId: id,
  productName: z.string(),
  lotNumber: z.string(),
  expiryDate: isoDate.nullable(),
  locationId: id,
  locationName: z.string(),
  theoreticalQty: z.number().int().min(0),
  countedQty: z.number().int().min(0).nullable(),
  difference: z.number().int().nullable(),
  countedBy: UserRef.nullable(),
  countedAt: isoDateTime.nullable(),
});
export type InventoryLine = z.infer<typeof InventoryLine>;

export const InventoryDetail = InventorySummary.extend({ lines: z.array(InventoryLine) });

const countedQty = z.number().int().min(0).max(1_000_000);

/** Ligne comptée : lot existant, ou lot désigné par (produit, numéro, péremption). */
export const PutInventoryLineInput = z.union([
  z.strictObject({ lotId: id, locationId: id, countedQty }),
  z.strictObject({
    productId: id,
    lotNumber: lotNumber.or(z.literal('')),
    expiryDate: isoDate.nullable(),
    locationId: id,
    countedQty,
  }),
]);

export const ValidateInventoryInput = z.strictObject({
  zeroUncounted: z.boolean(),
  confirm: confirmTrue,
});
export const ValidateInventoryResult = z.object({ movementsCreated: z.number().int().min(0) });
