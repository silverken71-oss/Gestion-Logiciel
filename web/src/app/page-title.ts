import { useEffect } from 'react';

export const APP_NAME = 'Gestion du stock';

/** Titre du document propre à chaque écran (WCAG 2.4.2). */
export function usePageTitle(title: string): void {
  useEffect(() => {
    document.title = `${title} – ${APP_NAME}`;
  }, [title]);
}
