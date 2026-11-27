import { z } from 'zod';

/** Pagination des listes (§4.1) : `?page=1&pageSize=50` (max 200). */
export const PAGE_SIZE_DEFAULT = 50;
export const PAGE_SIZE_MAX = 200;

export const paginationQuery = {
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(PAGE_SIZE_DEFAULT),
};

/** Réponse paginée `{ items, total, page, pageSize }`. */
export function paged<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    total: z.number().int().min(0),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1).max(PAGE_SIZE_MAX),
  });
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * Paramètre de tri en liste blanche : `?sort=name` ou `?sort=-expiry`.
 * Le résultat est un couple sûr à traduire en SQL par une table de correspondance côté serveur.
 */
export function sortQuery<const K extends string>(keys: readonly [K, ...K[]]) {
  const allowed = new Set<string>(keys);
  return z
    .string()
    .max(40)
    .refine((v) => allowed.has(v.startsWith('-') ? v.slice(1) : v), { message: 'Tri inconnu' })
    .transform((v) => ({
      key: (v.startsWith('-') ? v.slice(1) : v) as K,
      desc: v.startsWith('-'),
    }));
}
