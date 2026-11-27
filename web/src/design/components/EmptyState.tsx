import type { ReactElement, ReactNode } from 'react';
import { Icon, type IconName } from '../icons/Icon.js';
import styles from './EmptyState.module.css';

export interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  icon?: IconName;
  /** Action suivante proposée (bouton ou lien). */
  action?: ReactNode;
  /** Niveau du titre pour respecter la hiérarchie de la page (défaut h2). */
  headingLevel?: 2 | 3;
}

/** État vide : explique pourquoi la liste est vide et quoi faire ensuite. */
export function EmptyState({
  title,
  description,
  icon = 'box',
  action,
  headingLevel = 2,
}: EmptyStateProps): ReactElement {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <div className={styles.empty}>
      <span className={styles.icon}>
        <Icon name={icon} size={36} />
      </span>
      <Heading className={styles.title}>{title}</Heading>
      {description && <p className={styles.description}>{description}</p>}
      {action}
    </div>
  );
}
