import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router';
import { MAIN_CONTENT_ID, SkipLink } from '../design/components/SkipLink.js';
import { Icon } from '../design/icons/Icon.js';
import { usePageTitle } from './page-title.js';
import styles from './AuthLayout.module.css';

export interface AuthLayoutProps {
  title: string;
  children: ReactNode;
  width?: 'narrow' | 'wide';
}

/** Mise en page des écrans hors session : connexion, installation, mot de passe imposé. */
export function AuthLayout({ title, children, width = 'narrow' }: AuthLayoutProps): ReactElement {
  usePageTitle(title);
  return (
    <div className={styles.page}>
      <SkipLink />
      <div className={styles.brand} aria-hidden="true">
        <span className={styles.logo}>
          <Icon name="box" size={28} />
        </span>
        Gestion du stock
      </div>
      <main
        id={MAIN_CONTENT_ID}
        tabIndex={-1}
        className={`${styles.card} ${width === 'wide' ? styles.wide : styles.narrow}`}
      >
        <h1 className={styles.title}>{title}</h1>
        {children}
      </main>
      <p className={styles.footer}>
        Logiciel libre (AGPL-3.0) fonctionnant sur le réseau du cabinet.{' '}
        <Link to="/aide">Aide</Link>
      </p>
    </div>
  );
}
