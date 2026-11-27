import { z } from 'zod';
import { BARCODE_TYPES, LOCATION_TYPES, PRODUCT_STATES } from '../contracts/enums.js';
import { paged, paginationQuery, sortQuery } from '../contracts/pagination.js';
import { id, idParam, isoDate, isoDateTime, note, queryBool, text } from './common.js';

// ---- Catégories (EF-11) ----
export const Category = z.object({
  id,
  name: z.string(),
  defaultTracksLot: z.boolean(),
  defaultExpiryRequired: z.boolean(),
  isArchived: z.boolean(),
});
export type Category = z.infer<typeof Category>;
export const CategoryList = z.array(Category);

export const CreateCategoryInput = z.strictObject({
  name: text(1, 60),
  defaultTracksLot: z.boolean(),
  defaultExpiryRequired: z.boolean(),
});
export const UpdateCategoryInput = z
  .strictObject({
    name: text(1, 60).optional(),
    defaultTracksLot: z.boolean().optional(),
    defaultExpiryRequired: z.boolean().optional(),
    isArchived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });

// ---- Codes-barres (EF-13) ----
/** Valeur brute saisie : caractères imprimables ASCII uniquement. */
export const barcodeValue = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[\x21-\x7E]+$/, { message: 'Caractères non autorisés' });

export const Barcode = z.object({
  id,
  type: z.enum(BARCODE_TYPES),
  value: z.string(),
  normalized: z.string(),
});
export type Barcode = z.infer<typeof Barcode>;

export const AddBarcodeInput = z.strictObject({
  value: barcodeValue,
  /** Déduit par le serveur si absent (GTIN valide → type GS1, sinon INTERNAL). */
  type: z.enum(BARCODE_TYPES).optional(),
});
export const BarcodeParams = z.strictObject({ id: idParam, barcodeId: idParam });

// ---- Produits (EF-10, EF-12, EF-14, EF-15) ----
const productFields = {
  name: text(1, 200),
  categoryId: id,
  stockUnit: text(1, 30),
  packSize: z.number().int().min(1).max(100_000),
  lowThreshold: z.number().int().min(0).max(1_000_000),
  targetQty: z.number().int().min(0).max(1_000_000),
  supplier: text(1, 100).nullable(),
  tracksLot: z.boolean(),
  expiryRequired: z.boolean(),
  coldChain: z.boolean(),
  narcotic: z.boolean(),
  sample: z.boolean(),
  notes: note.nullable(),
};

/** Création (tout utilisateur, décision client 8.4-3). Drapeaux absents = défauts de la catégorie. */
export const CreateProductInput = z.strictObject({
  name: productFields.name,
  categoryId: productFields.categoryId,
  stockUnit: productFields.stockUnit.default('unité'),
  packSize: productFields.packSize.default(1),
  lowThreshold: productFields.lowThreshold.default(0),
  targetQty: productFields.targetQty.default(0),
  supplier: productFields.supplier.optional(),
  tracksLot: z.boolean().optional(),
  expiryRequired: z.boolean().optional(),
  coldChain: z.boolean().default(false),
  narcotic: z.boolean().default(false),
  sample: z.boolean().default(false),
  notes: productFields.notes.optional(),
  barcodes: z.array(AddBarcodeInput).max(10).default([]),
});

/** Modification avec verrouillage optimiste (`version`) → 409 VERSION_CONFLICT si périmé. */
export const UpdateProductInput = z.strictObject({
  version: z.number().int().min(1),
  name: productFields.name.optional(),
  categoryId: productFields.categoryId.optional(),
  stockUnit: productFields.stockUnit.optional(),
  packSize: productFields.packSize.optional(),
  lowThreshold: productFields.lowThreshold.optional(),
  targetQty: productFields.targetQty.optional(),
  supplier: productFields.supplier.optional(),
  tracksLot: z.boolean().optional(),
  expiryRequired: z.boolean().optional(),
  coldChain: z.boolean().optional(),
  narcotic: z.boolean().optional(),
  sample: z.boolean().optional(),
  notes: productFields.notes.optional(),
});

export const ProductListQuery = z.strictObject({
  q: text(0, 100).optional(),
  categoryId: idParam.optional(),
  locationId: idParam.optional(),
  state: z.enum(PRODUCT_STATES).optional(),
  includeArchived: queryBool.optional(),
  sort: sortQuery(['name', 'totalQty', 'category']).optional(),
  ...paginationQuery,
});

export const ProductListItem = z.object({
  id,
  name: z.string(),
  category: z.object({ id, name: z.string() }),
  stockUnit: z.string(),
  totalQty: z.number().int().min(0),
  lowThreshold: z.number().int(),
  state: z.enum(PRODUCT_STATES),
  nearestExpiry: isoDate.nullable(),
  coldChain: z.boolean(),
  narcotic: z.boolean(),
  sample: z.boolean(),
  isArchived: z.boolean(),
});
export const ProductList = paged(ProductListItem);

export const StockLineDetail = z.object({
  lotId: id,
  lotNumber: z.string(),
  expiryDate: isoDate.nullable(),
  location: z.object({ id, name: z.string(), type: z.enum(LOCATION_TYPES) }),
  quantity: z.number().int().min(0),
});

export const ProductDetail = z.object({
  id,
  name: z.string(),
  category: z.object({ id, name: z.string() }),
  stockUnit: z.string(),
  packSize: z.number().int(),
  lowThreshold: z.number().int(),
  targetQty: z.number().int(),
  supplier: z.string().nullable(),
  tracksLot: z.boolean(),
  expiryRequired: z.boolean(),
  coldChain: z.boolean(),
  narcotic: z.boolean(),
  sample: z.boolean(),
  hadStock: z.boolean(),
  notes: z.string().nullable(),
  isArchived: z.boolean(),
  version: z.number().int(),
  totalQty: z.number().int().min(0),
  state: z.enum(PRODUCT_STATES),
  barcodes: z.array(Barcode),
  stockLines: z.array(StockLineDetail),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type ProductDetail = z.infer<typeof ProductDetail>;

// ---- Scan (§7, EF-20 à EF-26) ----
/** Chaîne brute lue par la douchette ou la caméra : seul contrôle admis, le séparateur GS (\x1D). */
export const ScanResolveInput = z.strictObject({
  raw: z
    .string()
    .min(1)
    .max(256)
    // eslint-disable-next-line no-control-regex
    .refine((v) => !/[\u0000-\u001C\u001E-\u001F\u007F-\u009F]/u.test(v), {
      message: 'Caractère non autorisé',
    }),
});

export const ScanResolveResult = z.object({
  parsed: z.object({
    kind: z.enum(['GTIN', 'GS1', 'INTERNAL']),
    gtin14: z.string().optional(),
    lot: z.string().optional(),
    expiry: isoDate.optional(),
    serial: z.string().optional(),
  }),
  product: z
    .object({
      id,
      name: z.string(),
      tracksLot: z.boolean(),
      expiryRequired: z.boolean(),
      coldChain: z.boolean(),
      narcotic: z.boolean(),
      isArchived: z.boolean(),
    })
    .optional(),
  lot: z.object({ id, lotNumber: z.string(), expiryDate: isoDate.nullable() }).optional(),
  warnings: z.array(z.string()),
});
