import { z } from 'zod';
import {
  EXIT_REASONS,
  LOCATION_TYPES,
  MOVEMENT_REASONS,
  MOVEMENT_TYPES,
  PRODUCT_STATES,
} from '../contracts/enums.js';
import { paged, paginationQuery, sortQuery } from '../contracts/pagination.js';
import {
  id,
  idParam,
  isoDate,
  isoDateTime,
  note,
  noteRequired,
  operationId,
  quantity,
  quantityOrZero,
  queryBool,
  text,
  UserRef,
} from './common.js';

/** Numéro de lot (AI 10 GS1 : 20 caractères maximum). */
export const lotNumber = text(1, 20);

// ---- Consultation du stock ----
export const StockQuery = z.strictObject({
  locationId: idParam.optional(),
  categoryId: idParam.optional(),
  productId: idParam.optional(),
  expiresBefore: isoDate.optional(),
  includeExpired: queryBool.optional(),
  sort: sortQuery(['expiry', 'product', 'location', 'quantity']).optional(),
  ...paginationQuery,
});

export const StockLine = z.object({
  product: z.object({
    id,
    name: z.string(),
    stockUnit: z.string(),
    coldChain: z.boolean(),
    narcotic: z.boolean(),
  }),
  lot: z.object({ id, lotNumber: z.string(), expiryDate: isoDate.nullable() }),
  location: z.object({ id, name: z.string(), type: z.enum(LOCATION_TYPES) }),
  quantity: z.number().int().min(0),
  state: z.enum(PRODUCT_STATES),
  /** Jours restants avant péremption (négatif si périmé, null si sans date). */
  daysToExpiry: z.number().int().nullable(),
});
export const StockLineList = paged(StockLine);

// ---- Liste à commander (EF-81, EF-62, EF-67) ----
export const OrderSuggestions = z.object({
  groups: z.array(
    z.object({
      supplier: z.string().nullable(),
      lines: z.array(
        z.object({
          productId: id,
          productName: z.string(),
          stockUnit: z.string(),
          packSize: z.number().int(),
          totalQty: z.number().int().min(0),
          lowThreshold: z.number().int(),
          targetQty: z.number().int(),
          /** Quantité suggérée, arrondie au conditionnement supérieur. */
          suggestedQty: z.number().int().min(0),
          reasons: z.array(z.enum(['STOCK_BAS', 'RUPTURE', 'TROUSSE_INCOMPLETE'])),
        }),
      ),
    }),
  ),
});

// ---- Mouvements ----
export const Movement = z.object({
  id,
  operationId: z.string(),
  lineNo: z.number().int(),
  type: z.enum(MOVEMENT_TYPES),
  product: z.object({ id, name: z.string() }),
  lot: z.object({ id, lotNumber: z.string(), expiryDate: isoDate.nullable() }),
  fromLocation: z.object({ id, name: z.string() }).nullable(),
  toLocation: z.object({ id, name: z.string() }).nullable(),
  quantity: z.number().int(),
  reason: z.enum(MOVEMENT_REASONS).nullable(),
  note: z.string().nullable(),
  fefoOverride: z.boolean(),
  cancelsMovementId: id.nullable(),
  cancelledByMovementId: id.nullable(),
  inventorySessionId: id.nullable(),
  user: UserRef,
  occurredAt: isoDateTime,
  createdAt: isoDateTime,
});
export type Movement = z.infer<typeof Movement>;

/** Résultat de toute opération de stock (rejouable via `operationId`). */
export const OperationResult = z.object({
  operationId: z.string(),
  movements: z.array(Movement),
});
export type OperationResult = z.infer<typeof OperationResult>;

/** Entrée multi-lignes (EF-32, EF-39) : 1 à 50 lignes en une transaction. */
export const EntryLineInput = z.strictObject({
  productId: id,
  locationId: id,
  lotNumber: lotNumber.optional(),
  expiryDate: isoDate.optional(),
  quantity,
  /** `pack` : quantité exprimée en conditionnements (× packSize, EF-14). */
  unit: z.enum(['stock', 'pack']),
  receivedAt: isoDate.optional(),
  note: note.optional(),
  /** Confirmation explicite d'un produit froid rangé hors frigo (EF-65). */
  confirmColdChain: z.boolean().optional(),
});
export const EntriesInput = z.strictObject({
  operationId,
  lines: z.array(EntryLineInput).min(1).max(50),
});

export const ExitPreviewInput = z.strictObject({ productId: id, locationId: id, quantity });
export const ExitPreview = z.object({
  available: z.number().int().min(0),
  allocation: z.array(
    z.object({
      lotId: id,
      lotNumber: z.string(),
      expiryDate: isoDate.nullable(),
      quantity: z.number().int().min(1),
    }),
  ),
});

/** Sortie : FEFO multi-lots si `lotId` absent (EF-33, EF-36). */
export const ExitInput = z.strictObject({
  operationId,
  productId: id,
  locationId: id,
  quantity,
  reason: z.enum(EXIT_REASONS),
  lotId: id.optional(),
  confirmFefoOverride: z.boolean().optional(),
  note: note.optional(),
});

export const TransferInput = z
  .strictObject({
    operationId,
    lotId: id,
    fromLocationId: id,
    toLocationId: id,
    quantity,
    note: note.optional(),
    /** Confirmation explicite d'un produit froid transféré hors frigo (EF-65). */
    confirmColdChain: z.boolean().optional(),
  })
  .refine((v) => v.fromLocationId !== v.toLocationId, {
    message: 'Source et destination identiques',
    path: ['toLocationId'],
  });

/** Régularisation admin (motif CORRECTION). */
export const AdjustmentInput = z.strictObject({
  operationId,
  lotId: id,
  locationId: id,
  newQuantity: quantityOrZero,
  note: noteRequired,
});

export const CancelMovementInput = z.strictObject({ note: noteRequired });

export const MovementListQuery = z.strictObject({
  productId: idParam.optional(),
  lotId: idParam.optional(),
  locationId: idParam.optional(),
  userId: idParam.optional(),
  type: z.enum(MOVEMENT_TYPES).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  sort: sortQuery(['createdAt']).optional(),
  ...paginationQuery,
});
export const MovementList = paged(Movement);
