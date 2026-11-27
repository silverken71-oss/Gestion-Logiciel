import { useCallback } from 'react';
import { useSearchParams } from 'react-router';

export interface UrlParams {
  get: (key: string) => string;
  /** Met à jour les paramètres (valeur vide ou `null` = retirer) ; revient à la page 1 sauf si `page` est fourni. */
  set: (patch: Record<string, string | null>) => void;
  page: number;
  setPage: (page: number) => void;
}

/** Filtres, tri et page conservés dans l'URL (liens partageables, retour du navigateur). */
export function useUrlParams(): UrlParams {
  const [sp, setSp] = useSearchParams();
  const set = useCallback(
    (patch: Record<string, string | null>) => {
      setSp(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === null || v === '') next.delete(k);
            else next.set(k, v);
          }
          if (!('page' in patch)) next.delete('page');
          return next;
        },
        { replace: true },
      );
    },
    [setSp],
  );
  const raw = Number(sp.get('page'));
  const page = Number.isInteger(raw) && raw >= 1 ? raw : 1;
  return {
    get: (key) => sp.get(key) ?? '',
    set,
    page,
    setPage: (p) => set({ page: p > 1 ? String(p) : null }),
  };
}

/** Entier positif tiré d'un paramètre (sinon `undefined`, pour une requête). */
export function numParam(value: string): number | undefined {
  return /^\d{1,9}$/.test(value) ? Number(value) : undefined;
}

/** Tri `?tri=-name` ↔ état du tableau. */
export function parseSort(value: string): { key: string; desc: boolean } | null {
  if (!value) return null;
  return value.startsWith('-') ? { key: value.slice(1), desc: true } : { key: value, desc: false };
}

export function formatSort(sort: { key: string; desc: boolean }): string {
  return `${sort.desc ? '-' : ''}${sort.key}`;
}
