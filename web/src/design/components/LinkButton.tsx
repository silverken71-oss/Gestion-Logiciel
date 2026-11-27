import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router';
import { Icon, type IconName } from '../icons/Icon.js';
import type { ButtonVariant } from './Button.js';
import { cx } from './cx.js';
import styles from './Button.module.css';

export interface LinkButtonProps {
  to: string;
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  icon?: IconName;
  children: ReactNode;
}

/** Lien de navigation présenté comme un bouton (même apparence et même cible ≥ 48 px). */
export function LinkButton({
  to,
  variant = 'primary',
  size = 'md',
  icon,
  children,
}: LinkButtonProps): ReactElement {
  return (
    <Link to={to} className={cx(styles.button, styles[variant], size === 'sm' && styles.small)}>
      {icon && <Icon name={icon} size={size === 'sm' ? 20 : 24} />}
      {children}
    </Link>
  );
}
