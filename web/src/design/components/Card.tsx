import { useId, type ReactElement, type ReactNode } from 'react';
import { cx } from './cx.js';
import styles from './Card.module.css';

export interface CardProps {
  title?: string;
  headingLevel?: 2 | 3;
  /** Élément à droite du titre (lien « Tout voir », bouton). */
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Ancre (sommaire, lien d'évitement interne). */
  id?: string;
}

/** Panneau de contenu (`<section>` nommée par son titre). */
export function Card({
  title,
  headingLevel = 2,
  extra,
  children,
  className,
  id,
}: CardProps): ReactElement {
  const titleId = useId();
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section
      id={id}
      tabIndex={id ? -1 : undefined}
      className={cx(styles.card, className)}
      aria-labelledby={title ? titleId : undefined}
    >
      {(title || extra) && (
        <div className={styles.header}>
          {title && (
            <Heading id={titleId} className={styles.title}>
              {title}
            </Heading>
          )}
          {extra}
        </div>
      )}
      {children}
    </section>
  );
}

export interface PageHeaderProps {
  title: string;
  intro?: ReactNode;
  /** Une seule action principale par écran (§7). */
  actions?: ReactNode;
}

/** En-tête de page : `<h1>` unique, introduction courte, action principale. */
export function PageHeader({ title, intro, actions }: PageHeaderProps): ReactElement {
  return (
    <div className={styles.pageHeader}>
      <div>
        <h1 className={styles.pageTitle}>{title}</h1>
        {intro && <p className={styles.pageIntro}>{intro}</p>}
      </div>
      {actions && <div className={styles.pageActions}>{actions}</div>}
    </div>
  );
}
