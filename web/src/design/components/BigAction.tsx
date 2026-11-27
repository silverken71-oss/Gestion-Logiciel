import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { Icon, type IconName } from '../icons/Icon.js';
import { cx } from './cx.js';
import styles from './BigAction.module.css';

export interface BigActionProps {
  label: string;
  icon: IconName;
  description?: string;
  /** Teinte d'accent (jamais seule porteuse de sens : le libellé suffit). */
  tone?: 'primary' | 'in' | 'out' | 'neutral';
  /** Lien interne (navigation) ; sinon bouton avec `onClick`. */
  to?: string;
  onClick?: () => void;
  disabled?: boolean;
  /** Raccourci clavier affiché (ex. « F2 »), purement informatif. */
  shortcut?: string;
}

/** Gros bouton d'action du tableau de bord (≥ 96 px de haut, §7). */
export function BigAction({
  label,
  icon,
  description,
  tone = 'primary',
  to,
  onClick,
  disabled,
  shortcut,
}: BigActionProps): ReactElement {
  const content = (
    <>
      <span className={styles.icon}>
        <Icon name={icon} size={32} />
      </span>
      <span className={styles.text}>
        <span className={styles.label}>{label}</span>
        {description && <span className={styles.description}>{description}</span>}
        {shortcut && (
          <span className={styles.description}>
            Raccourci : <kbd>{shortcut}</kbd>
          </span>
        )}
      </span>
    </>
  );
  const className = cx(styles.action, styles[tone]);
  if (to && !disabled) {
    return (
      <Link to={to} className={className} onClick={onClick}>
        {content}
      </Link>
    );
  }
  return (
    <button type="button" className={className} onClick={onClick} disabled={disabled}>
      {content}
    </button>
  );
}
