/**
 * Erreur applicative typée (§9.1) : seul type d'erreur dont le contenu est renvoyé au client.
 * Toute autre exception devient un 500 `INTERNAL_ERROR` générique (jamais de pile ni de SQL).
 */
import { ERROR_STATUS, errorMessage, type ErrorCode } from '@gestion-stock/shared';

export interface AppErrorOptions {
  /** Erreurs par champ (`{ quantity: "…" }`), pour `aria-describedby` côté client. */
  fields?: Record<string, string>;
  /** Message explicite (sinon message français par défaut du code). */
  message?: string;
  cause?: unknown;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown> | undefined;
  readonly fields: Record<string, string> | undefined;

  constructor(
    code: ErrorCode,
    status: number = ERROR_STATUS[code],
    details?: Record<string, unknown>,
    options: AppErrorOptions = {},
  ) {
    super(options.message ?? errorMessage(code, details), { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
    this.fields = options.fields;
  }

  /** Raccourci avec le statut par défaut du code. */
  static of(
    code: ErrorCode,
    details?: Record<string, unknown>,
    options?: AppErrorOptions,
  ): AppError {
    return new AppError(code, ERROR_STATUS[code], details, options);
  }

  toBody(): {
    error: {
      code: ErrorCode;
      message: string;
      fields?: Record<string, string>;
      details?: Record<string, unknown>;
    };
  } {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.fields ? { fields: this.fields } : {}),
        ...(this.details ? { details: this.details } : {}),
      },
    };
  }
}
