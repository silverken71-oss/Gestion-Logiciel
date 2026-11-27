import type { ReactElement } from 'react';
import styles from './SkipLink.module.css';

export const MAIN_CONTENT_ID = 'contenu';

/** Lien d'évitement (premier élément focalisable de chaque page, RGAA 12.7). */
export function SkipLink({
  targetId = MAIN_CONTENT_ID,
  children = 'Aller au contenu principal',
}: {
  targetId?: string;
  children?: string;
}): ReactElement {
  return (
    <a
      className={styles.skip}
      href={`#${targetId}`}
      onClick={(e) => {
        // Déplace réellement le focus (certains navigateurs ne le font pas avec un routeur SPA).
        const target = document.getElementById(targetId);
        if (target) {
          e.preventDefault();
          target.focus();
          target.scrollIntoView?.();
        }
      }}
    >
      {children}
    </a>
  );
}
