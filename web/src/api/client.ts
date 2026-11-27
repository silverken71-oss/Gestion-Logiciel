/**
 * Client d'API typé depuis `shared/contracts/routes.ts` (§9.1) :
 * `api.call('createExit', { body })` → `Promise<OperationResult>`.
 *
 * - Types : importés du contrat (`import type`), aucun schéma zod embarqué (voir route-table.ts).
 * - CSRF : jeton gardé en mémoire uniquement (jamais de stockage persistant), envoyé en
 *   `X-CSRF-Token` sur toute méthode non sûre ; renouvelé une fois via `/auth/me` si refusé.
 * - 401 sur une route non publique → `onUnauthorized` (le routeur renvoie vers /connexion).
 * - 403 `PASSWORD_CHANGE_REQUIRED` → `onPasswordChangeRequired`.
 * - Erreurs : `ApiError` au message français (`api/errors.ts`).
 */
import type { z } from 'zod';
import type { RouteName, RouteResponse, Routes } from '@gestion-stock/shared';
import { ApiError, parseErrorBody } from './errors.js';
import { ROUTE_TABLE, type RouteEntry } from './route-table.js';

type Def<K extends RouteName> = Routes[K];
type Has<K extends RouteName, F extends string> = F extends keyof Def<K>
  ? Def<K>[F] extends z.ZodType
    ? true
    : false
  : false;
type Out<K extends RouteName, F extends string> = F extends keyof Def<K>
  ? Def<K>[F] extends z.ZodType
    ? z.output<Def<K>[F]>
    : never
  : never;
type In<K extends RouteName, F extends string> = F extends keyof Def<K>
  ? Def<K>[F] extends z.ZodType
    ? z.input<Def<K>[F]>
    : never
  : never;

/** Corps brut des routes CSV (import) et binaire (restauration). */
type RawBody<K extends RouteName> = K extends 'importProducts'
  ? string
  : K extends 'uploadRestore'
    ? Blob
    : never;
/** Query typée ; distribue sur les unions (ex. `dry-run` | `commit` + jeton). */
type QueryOf<K extends RouteName> =
  Out<K, 'query'> extends infer O
    ? O extends unknown
      ? { [P in keyof O & string]?: QueryValue }
      : never
    : never;

export type QueryValue =
  string | number | boolean | null | undefined | ReadonlyArray<string | number>;

/** Entrées d'un appel : `body`/`params` exigés si la route les déclare ; `query` toujours facultative. */
export type CallInput<K extends RouteName> = (Has<K, 'body'> extends true
  ? { body: In<K, 'body'> }
  : { body?: RawBody<K> }) &
  (Has<K, 'params'> extends true
    ? { params: { [P in keyof Out<K, 'params'> & string]: string | number } }
    : { params?: never }) &
  (Has<K, 'query'> extends true ? { query?: QueryOf<K> } : { query?: never }) & {
    signal?: AbortSignal;
    /** Délai maximal en ms (défaut 30 s). */
    timeoutMs?: number;
  };

type NeedsInput<K extends RouteName> =
  Has<K, 'body'> extends true ? true : Has<K, 'params'> extends true ? true : false;
export type CallArgs<K extends RouteName> =
  NeedsInput<K> extends true ? [input: CallInput<K>] : [input?: CallInput<K>];

export interface DownloadResult {
  blob: Blob;
  filename: string;
}

export interface ApiClientOptions {
  fetch?: typeof fetch;
  defaultTimeoutMs?: number;
}

type Listener<A extends unknown[]> = (...args: A) => void;

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const CSRF_SOURCES = new Set<RouteName>(['login', 'setup', 'me']);

/** Remplace `:param` par sa valeur encodée ; refuse un paramètre manquant. */
export function buildPath(path: string, params?: Record<string, string | number>): string {
  return path.replace(/:([A-Za-z]+)/g, (_m, name: string) => {
    const value = params?.[name];
    if (value === undefined || value === '')
      throw new Error(`Paramètre de chemin manquant : ${name}`);
    return encodeURIComponent(String(value));
  });
}

/** Sérialise la query (valeurs vides ignorées, booléens `true`/`false`, tableaux répétés). */
export function buildQuery(query?: Record<string, QueryValue>): string {
  if (!query) return '';
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      for (const v of value as ReadonlyArray<string | number>) sp.append(key, String(v));
    } else {
      sp.append(key, String(value));
    }
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

/** Nom de fichier depuis `Content-Disposition` (caractères sûrs uniquement). */
export function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  const plain = /filename="?([^";]+)"?/i.exec(header);
  let name = fallback;
  try {
    name = star?.[1] ? decodeURIComponent(star[1]) : (plain?.[1] ?? fallback);
  } catch {
    name = plain?.[1] ?? fallback;
  }
  const safe = name.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 120);
  return safe || fallback;
}

export class ApiClient {
  private csrfToken: string | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultTimeoutMs: number;
  private readonly unauthorized = new Set<Listener<[ApiError]>>();
  private readonly passwordRequired = new Set<Listener<[]>>();
  private readonly activity = new Set<Listener<[]>>();
  private readonly networkFailure = new Set<Listener<[]>>();

  constructor(options: ApiClientOptions = {}) {
    this.fetchImpl = options.fetch ?? ((...args) => globalThis.fetch(...args));
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 30_000;
  }

  setCsrfToken(token: string | null): void {
    this.csrfToken = token;
  }

  hasCsrfToken(): boolean {
    return this.csrfToken !== null;
  }

  /** Session terminée (401 sur une route protégée). */
  onUnauthorized(fn: Listener<[ApiError]>): () => void {
    this.unauthorized.add(fn);
    return () => this.unauthorized.delete(fn);
  }

  onPasswordChangeRequired(fn: Listener<[]>): () => void {
    this.passwordRequired.add(fn);
    return () => this.passwordRequired.delete(fn);
  }

  /** Réponse réussie d'une route authentifiée : le serveur a prolongé la session. */
  onActivity(fn: Listener<[]>): () => void {
    this.activity.add(fn);
    return () => this.activity.delete(fn);
  }

  /** Échec réseau ou délai dépassé (serveur injoignable) : bascule hors ligne (WP12). */
  onNetworkFailure(fn: Listener<[]>): () => void {
    this.networkFailure.add(fn);
    return () => this.networkFailure.delete(fn);
  }

  async call<K extends RouteName>(name: K, ...args: CallArgs<K>): Promise<RouteResponse<K>> {
    const res = await this.send(name, (args[0] ?? {}) as CallInput<K>, 'application/json');
    if (res.status === 204) return undefined as RouteResponse<K>;
    let data: unknown;
    try {
      data = await res.json();
    } catch {
      throw new ApiError('UNEXPECTED_RESPONSE', res.status);
    }
    if (CSRF_SOURCES.has(name) && data && typeof data === 'object' && 'csrfToken' in data) {
      const token = data.csrfToken;
      if (typeof token === 'string') this.csrfToken = token;
    }
    return data as RouteResponse<K>;
  }

  /**
   * GET conditionnel (`If-None-Match`) : `notModified` sur 304, sinon corps JSON et ETag reçu.
   */
  async callConditional<K extends RouteName>(
    name: K,
    ifNoneMatch: string | null,
    ...args: CallArgs<K>
  ): Promise<
    { notModified: true } | { notModified: false; data: RouteResponse<K>; etag: string | null }
  > {
    const res = await this.send(
      name,
      (args[0] ?? {}) as CallInput<K>,
      'application/json',
      false,
      ifNoneMatch,
    );
    if (res.status === 304) return { notModified: true };
    let data: unknown;
    try {
      data = await res.json();
    } catch {
      throw new ApiError('UNEXPECTED_RESPONSE', res.status);
    }
    return { notModified: false, data: data as RouteResponse<K>, etag: res.headers.get('ETag') };
  }

  /** Téléchargement d'une route « fichier » (exports, sauvegardes, modèle CSV, certificat). */
  async download<K extends RouteName>(name: K, ...args: CallArgs<K>): Promise<DownloadResult> {
    const res = await this.send(name, (args[0] ?? {}) as CallInput<K>, '*/*');
    const blob = await res.blob();
    return {
      blob,
      filename: filenameFromDisposition(res.headers.get('Content-Disposition'), 'fichier'),
    };
  }

  private async send<K extends RouteName>(
    name: K,
    input: CallInput<K>,
    accept: string,
    retried = false,
    ifNoneMatch: string | null = null,
  ): Promise<Response> {
    const route: RouteEntry = ROUTE_TABLE[name];
    const url = buildPath(route.path, input.params) + buildQuery(input.query);
    const headers: Record<string, string> = { Accept: accept };
    let body: BodyInit | undefined;
    if (input.body !== undefined) {
      if (route.bodyKind === 'csv') {
        headers['Content-Type'] = 'text/csv; charset=utf-8';
        body = input.body as string;
      } else if (route.bodyKind === 'binary') {
        headers['Content-Type'] = 'application/octet-stream';
        body = input.body as Blob;
      } else {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(input.body);
      }
    }
    if (ifNoneMatch) headers['If-None-Match'] = ifNoneMatch;
    if (UNSAFE.has(route.method) && this.csrfToken) headers['X-CSRF-Token'] = this.csrfToken;

    const res = await this.fetchWithTimeout(url, {
      method: route.method,
      headers,
      body,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: input.signal,
      timeoutMs: input.timeoutMs ?? this.defaultTimeoutMs,
    });
    if (res.ok || (res.status === 304 && ifNoneMatch)) {
      if (route.access !== 'public') for (const fn of this.activity) fn();
      return res;
    }
    const error = parseErrorBody(res.status, await res.json().catch(() => null));

    // Jeton CSRF périmé (session régénérée ailleurs) : on le renouvelle une seule fois.
    if (error.code === 'CSRF_INVALID' && !retried && name !== 'me' && route.access !== 'public') {
      try {
        await this.call('me');
        return await this.send(name, input, accept, true, ifNoneMatch);
      } catch {
        throw error;
      }
    }
    if (res.status === 401 && route.access !== 'public') {
      this.csrfToken = null;
      for (const fn of this.unauthorized) fn(error);
    } else if (error.code === 'PASSWORD_CHANGE_REQUIRED') {
      for (const fn of this.passwordRequired) fn();
    }
    throw error;
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit & { timeoutMs: number; signal?: AbortSignal | null },
  ): Promise<Response> {
    const { timeoutMs, signal, ...rest } = init;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onAbort = (): void => controller.abort();
    if (signal?.aborted) controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await this.fetchImpl(url, { ...rest, signal: controller.signal });
    } catch {
      if (!signal?.aborted || timedOut) for (const fn of this.networkFailure) fn();
      if (timedOut) throw new ApiError('TIMEOUT', 0);
      if (signal?.aborted) throw new ApiError('ABORTED', 0);
      throw new ApiError('NETWORK_ERROR', 0);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
}

/** Client unique de l'application. */
export const api = new ApiClient();
