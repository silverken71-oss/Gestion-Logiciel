import { z } from 'zod';

/**
 * Codes d'erreur de l'API (§4.1) et statut HTTP par défaut.
 * Le message affiché est produit par `shared/i18n/fr.ts` à partir du code et des détails :
 * jamais de pile d'appels ni de SQL dans une réponse.
 */
export const ERROR_STATUS = {
  // 400
  VALIDATION_ERROR: 400,
  INVALID_JSON: 400,
  // 401
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  SESSION_EXPIRED: 401,
  DEVICE_NOT_PAIRED: 401,
  DEVICE_REVOKED: 401,
  // 403
  FORBIDDEN: 403,
  PASSWORD_CHANGE_REQUIRED: 403,
  CSRF_INVALID: 403,
  ORIGIN_INVALID: 403,
  IP_FORBIDDEN: 403,
  LOCAL_ONLY: 403,
  SETUP_TOKEN_INVALID: 403,
  // 404
  NOT_FOUND: 404,
  // 409
  CONFLICT: 409,
  VERSION_CONFLICT: 409,
  BARCODE_TAKEN: 409,
  STOCK_INSUFFICIENT: 409,
  INVALID_CANCELLATION: 409,
  ALREADY_CANCELLED: 409,
  OPERATION_ID_CONFLICT: 409,
  SETUP_ALREADY_DONE: 409,
  INVENTORY_CLOSED: 409,
  INVENTORY_ALREADY_OPEN: 409,
  LAST_ADMIN: 409,
  IMMUTABLE: 409,
  // 413 / 415 / 421
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  MISDIRECTED_REQUEST: 421,
  // 422 : requête bien formée mais refusée par une règle métier
  INVALID_BARCODE: 422,
  LOT_REQUIRED: 422,
  EXPIRY_REQUIRED: 422,
  COLD_CHAIN_CONFIRMATION_REQUIRED: 422,
  FEFO_OVERRIDE_CONFIRMATION_REQUIRED: 422,
  PASSWORD_POLICY: 422,
  BACKUP_INVALID: 422,
  RECOVERY_CODE_INVALID: 422,
  IMPORT_INVALID: 422,
  // 429 / 5xx
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  INTEGRITY_ERROR: 500,
  SERVICE_BUSY: 503,
} as const satisfies Record<string, number>;

export type ErrorCode = keyof typeof ERROR_STATUS;
export const ERROR_CODES = Object.keys(ERROR_STATUS) as ErrorCode[];

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.hasOwn(ERROR_STATUS, value);
}

/** Corps de toute réponse d'erreur : `{ error: { code, message, fields?, details? } }`. */
export const ErrorBody = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES as [ErrorCode, ...ErrorCode[]]),
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;
