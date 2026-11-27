import { useCallback, useEffect, useRef, useState } from 'react';
import type { RouteName, RouteResponse } from '@gestion-stock/shared';
import { useApi } from './api-context.js';
import type { CallArgs, CallInput } from './client.js';
import { ApiError } from './errors.js';

export interface QueryState<T> {
  data: T | undefined;
  error: ApiError | null;
  isLoading: boolean;
  /** Relance la requête (après une écriture, bouton « Réessayer »). */
  reload: () => void;
}

/**
 * Lecture d'une route GET : annule la requête précédente quand les entrées changent ou au
 * démontage, ignore les réponses périmées. Pas de cache global (données toujours fraîches).
 */
export function useApiQuery<K extends RouteName>(
  name: K,
  input?: CallInput<K>,
  options: { enabled?: boolean } = {},
): QueryState<RouteResponse<K>> {
  const api = useApi();
  const enabled = options.enabled ?? true;
  const key = JSON.stringify({ q: input?.query ?? null, p: input?.params ?? null });
  const [state, setState] = useState<{
    data?: RouteResponse<K>;
    error: ApiError | null;
    loading: boolean;
  }>({ error: null, loading: enabled });
  const [nonce, setNonce] = useState(0);
  const inputRef = useRef(input);
  inputRef.current = input;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setState((s) => ({ ...s, loading: true, error: null }));
    const args = [
      { ...(inputRef.current ?? {}), signal: controller.signal },
    ] as unknown as CallArgs<K>;
    api.call(name, ...args).then(
      (data) => {
        if (!controller.signal.aborted) setState({ data, error: null, loading: false });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (!(error instanceof ApiError)) console.error(error);
        const apiError = error instanceof ApiError ? error : new ApiError('UNEXPECTED_RESPONSE', 0);
        setState((s) => ({ ...s, error: apiError, loading: false }));
      },
    );
    return () => controller.abort();
  }, [api, name, key, enabled, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data: state.data, error: state.error, isLoading: state.loading, reload };
}

export interface MutationState<A extends unknown[], T> {
  run: (...args: A) => Promise<T | undefined>;
  isPending: boolean;
  error: ApiError | null;
  reset: () => void;
}

/**
 * Écriture : expose `run`, l'état d'attente et la dernière erreur (affichable telle quelle).
 * `run` renvoie `undefined` en cas d'erreur (l'erreur est dans `error`).
 */
export function useMutation<A extends unknown[], T>(
  fn: (...args: A) => Promise<T>,
): MutationState<A, T> {
  const [isPending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const run = useCallback(async (...args: A) => {
    setPending(true);
    setError(null);
    try {
      return await fnRef.current(...args);
    } catch (e: unknown) {
      if (!(e instanceof ApiError)) console.error(e);
      setError(e instanceof ApiError ? e : new ApiError('UNEXPECTED_RESPONSE', 0));
      return undefined;
    } finally {
      setPending(false);
    }
  }, []);
  const reset = useCallback(() => setError(null), []);
  return { run, isPending, error, reset };
}
