import { useSyncExternalStore } from 'react';

/** Points de rupture (§7, §10.6) : téléphone < 600, cartes < 768, tablette < 1200. */
export const MEDIA = {
  phone: '(max-width: 599.98px)',
  cards: '(max-width: 767.98px)',
  belowDesktop: '(max-width: 1199.98px)',
} as const;

/** Abonnement à une media query (faux si `matchMedia` est indisponible). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window.matchMedia !== 'function') return () => undefined;
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
    () => false,
  );
}
