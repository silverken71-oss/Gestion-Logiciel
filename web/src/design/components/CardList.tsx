import type { ReactElement, ReactNode } from 'react';
import styles from './CardList.module.css';

export interface CardField<T> {
  label: string;
  render: (item: T) => ReactNode;
}

export interface CardListProps<T> {
  /** Nom accessible de la liste. */
  label: string;
  items: readonly T[];
  getKey: (item: T) => string | number;
  renderTitle: (item: T) => ReactNode;
  /** Paires libellé / valeur (liste de définitions). */
  fields?: ReadonlyArray<CardField<T>>;
  renderActions?: (item: T) => ReactNode;
  /** Niveau du titre des cartes (défaut h3). */
  headingLevel?: 2 | 3 | 4;
}

/** Liste de cartes (vue mobile des tableaux, listes d'alertes…). */
export function CardList<T>({
  label,
  items,
  getKey,
  renderTitle,
  fields = [],
  renderActions,
  headingLevel = 3,
}: CardListProps<T>): ReactElement {
  const Heading = ({ 2: 'h2', 3: 'h3', 4: 'h4' } as const)[headingLevel];
  return (
    <ul className={styles.list} aria-label={label}>
      {items.map((item) => (
        <li key={getKey(item)} className={styles.card}>
          <Heading className={styles.title}>{renderTitle(item)}</Heading>
          {fields.length > 0 && (
            <dl className={styles.fields}>
              {fields.map((f) => (
                <div key={f.label} className={styles.row}>
                  <dt>{f.label}</dt>
                  <dd>{f.render(item)}</dd>
                </div>
              ))}
            </dl>
          )}
          {renderActions && <div className={styles.actions}>{renderActions(item)}</div>}
        </li>
      ))}
    </ul>
  );
}
