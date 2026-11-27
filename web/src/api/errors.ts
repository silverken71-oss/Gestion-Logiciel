import type { ErrorCode } from '@gestion-stock/shared';
import { errorMessage } from '@gestion-stock/shared/i18n/fr';

/** Codes propres au client (aucune réponse exploitable du serveur). */
export type ClientErrorCode = 'NETWORK_ERROR' | 'TIMEOUT' | 'ABORTED' | 'UNEXPECTED_RESPONSE';
export type ApiErrorCode = ErrorCode | ClientErrorCode;

const CLIENT_MESSAGES: Record<ClientErrorCode, string> = {
  NETWORK_ERROR:
    'Le serveur ne répond pas. Vérifiez que le poste serveur est allumé et relié au réseau, puis réessayez.',
  TIMEOUT: 'Le serveur met trop de temps à répondre. Réessayez dans un instant.',
  ABORTED: 'Opération interrompue.',
  UNEXPECTED_RESPONSE: 'Réponse inattendue du serveur. Rechargez la page puis réessayez.',
};

/** Message français pour un code connu ; `null` si le code est inconnu. */
export function messageForCode(code: string, details?: Record<string, unknown>): string | null {
  if (Object.hasOwn(CLIENT_MESSAGES, code)) return CLIENT_MESSAGES[code as ClientErrorCode];
  // Garde contre les clés héritées (`constructor`…) : seuls les codes en MAJUSCULES existent.
  if (!/^[A-Z][A-Z0-9_]*$/.test(code)) return null;
  const m = errorMessage(code as ErrorCode, details) as string | undefined;
  return typeof m === 'string' ? m : null;
}

/** Erreur d'appel d'API : message en français, prêt à afficher ; erreurs par champ éventuelles. */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly fields: Readonly<Record<string, string>>;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(
    code: ApiErrorCode,
    status: number,
    options: {
      message?: string;
      fields?: Record<string, string>;
      details?: Record<string, unknown>;
    } = {},
  ) {
    super(
      messageForCode(code, options.details) ??
        options.message ??
        'Une erreur inattendue est survenue. Réessayez.',
    );
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.fields = options.fields ?? {};
    this.details = options.details ?? {};
  }

  /** Message d'un champ (`fields.quantity`) — chemins zod `admin.password` acceptés. */
  fieldError(name: string): string | undefined {
    return this.fields[name];
  }
}

/** Analyse un corps d'erreur `{ error: { code, message, fields?, details? } }` sans lui faire confiance. */
export function parseErrorBody(status: number, body: unknown): ApiError {
  const err =
    body && typeof body === 'object' && 'error' in body
      ? (body as { error: unknown }).error
      : undefined;
  if (!err || typeof err !== 'object') {
    return new ApiError(status >= 500 ? 'INTERNAL_ERROR' : 'UNEXPECTED_RESPONSE', status);
  }
  const e = err as Record<string, unknown>;
  const code = typeof e.code === 'string' ? e.code : 'UNEXPECTED_RESPONSE';
  const fields: Record<string, string> = {};
  if (e.fields && typeof e.fields === 'object') {
    for (const [k, v] of Object.entries(e.fields as Record<string, unknown>)) {
      if (typeof v === 'string') fields[k] = v;
    }
  }
  const details =
    e.details && typeof e.details === 'object' ? (e.details as Record<string, unknown>) : {};
  return new ApiError(code as ApiErrorCode, status, {
    message: typeof e.message === 'string' ? e.message : undefined,
    fields,
    details,
  });
}

/** Message affichable pour toute erreur levée (API, réseau, bogue). */
export function toUserMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return 'Une erreur inattendue est survenue. Réessayez.';
}
