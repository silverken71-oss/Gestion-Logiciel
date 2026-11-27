import { z } from 'zod';

// Messages de validation zod en français (client et serveur).
z.config(z.locales.fr());

/**
 * Briques de validation communes (§5.6) :
 * - objets `.strict()` en entrée (clés inconnues refusées) ;
 * - textes normalisés NFC, bornés, sans caractère de contrôle ;
 * - dates `YYYY-MM-DD` réelles ; entiers bornés.
 * Les schémas de réponse utilisent `z.object` (non strict) : à l'analyse, zod retire les clés
 * non déclarées, ce qui empêche toute fuite de champ (ex. hachage de mot de passe).
 */

// Caractères de contrôle C0/C1 et DEL (le séparateur GS \x1D n'est admis que dans /scan/resolve).
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/u;

/** Texte saisi : NFC, espaces de bord retirés, longueur bornée, aucun caractère de contrôle. */
export function text(min: number, max: number) {
  return z
    .string()
    .normalize('NFC')
    .trim()
    .min(min)
    .max(max)
    .refine((v) => !CONTROL_CHARS.test(v), { message: 'Caractère non autorisé' });
}

/** Note courte (EF-92) : 140 caractères maximum, jamais de donnée patient. */
export const NOTE_MAX = 140;
export const note = text(0, NOTE_MAX);
export const noteRequired = text(1, NOTE_MAX);

/** Identifiant numérique en base (entier positif). */
export const id = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
/** Identifiant passé dans l'URL ou la query (chaîne → entier). */
export const idParam = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const idParams = z.strictObject({ id: idParam });

/** Quantité entière dans l'unité de stock (bornes de la table `movements`). */
export const quantity = z.number().int().min(1).max(1_000_000);
export const quantityOrZero = z.number().int().min(0).max(1_000_000);

/** Date calendaire `YYYY-MM-DD` réelle (refuse 2026-02-30). */
export const isoDate = z.iso.date();
/** Horodatage ISO-8601 UTC avec millisecondes (`2026-11-27T08:15:00.000Z`). */
export const isoDateTime = z.iso.datetime({ precision: 3 });

/** UUID v4 généré par le client pour l'idempotence des opérations de stock (§4.1). */
export const operationId = z.uuidv4();

/** Booléen passé en query (`true|false|1|0`). */
export const queryBool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

/** Confirmation explicite d'une action irréversible. */
export const confirmTrue = z.literal(true);

/** Réponse vide (204). */
export const NoContent = z.undefined();

/** Accusé simple. */
export const Ok = z.object({ ok: z.literal(true) });

/** Résumé d'un utilisateur tel qu'affiché dans l'historique (jamais de donnée d'authentification). */
export const UserRef = z.object({ id, displayName: z.string() });

/**
 * Réponse « fichier » (exports, sauvegardes, certificat, modèle CSV) :
 * le serveur l'émet telle quelle avec `Content-Disposition`.
 */
export const FilePayload = z.object({
  contentType: z.string().min(1).max(100),
  filename: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[A-Za-z0-9._-]+$/),
  data: z.union([z.string(), z.instanceof(Uint8Array)]),
  inline: z.boolean().optional(),
});
export type FilePayload = z.infer<typeof FilePayload>;
