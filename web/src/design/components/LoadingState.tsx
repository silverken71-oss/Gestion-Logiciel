import type { ReactElement } from 'react';
import styles from './Button.module.css';
import cardStyles from './EmptyState.module.css';

/** Indicateur de chargement annoncé poliment (texte visible, pas seulement une animation). */
export function LoadingState({ label = 'Chargement…' }: { label?: string }): ReactElement {
  return (
    <div className={cardStyles.empty} role="status">
      <span className={styles.spinner} aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
