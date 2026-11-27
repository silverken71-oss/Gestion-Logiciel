import { z } from 'zod';

/** Limites de l'import CSV produits (§5.6). */
export const IMPORT_LIMITS = {
  maxBytes: 2 * 1024 * 1024,
  maxRows: 5000,
  maxColumns: 30,
  maxCellLength: 500,
} as const;

/** `dry-run` renvoie le rapport et un jeton ; `commit` exige ce jeton (même fichier). */
export const ImportProductsQuery = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('dry-run') }),
  z.strictObject({ mode: z.literal('commit'), token: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) }),
]);

export const ImportReport = z.object({
  mode: z.literal('dry-run'),
  token: z.string().nullable(),
  totalRows: z.number().int().min(0),
  validRows: z.number().int().min(0),
  errors: z.array(
    z.object({ row: z.number().int().min(1), column: z.string().nullable(), message: z.string() }),
  ),
});
export const ImportCommitted = z.object({ mode: z.literal('commit'), imported: z.number().int() });
export const ImportResult = z.discriminatedUnion('mode', [ImportReport, ImportCommitted]);
