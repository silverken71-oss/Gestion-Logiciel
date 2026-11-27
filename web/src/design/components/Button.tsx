import type { ButtonHTMLAttributes, ReactElement, ReactNode, Ref } from 'react';
import { Icon, type IconName } from '../icons/Icon.js';
import { cx } from './cx.js';
import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  icon?: IconName;
  iconPosition?: 'start' | 'end';
  /** Opération en cours : bouton inactif, `aria-busy`, le libellé reste lisible. */
  isLoading?: boolean;
  fullWidth?: boolean;
  /**
   * Bouton icône seule : le libellé (obligatoire) devient le nom accessible et l'infobulle.
   */
  iconOnly?: boolean;
  children: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * Bouton : verbe explicite (« Sortir 3 boîtes »), cible ≥ 48 px (44 px en `sm`).
 * `type="button"` par défaut pour éviter les soumissions involontaires.
 */
export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  iconPosition = 'start',
  isLoading = false,
  fullWidth = false,
  iconOnly = false,
  type = 'button',
  className,
  disabled,
  title,
  children,
  ref,
  ...rest
}: ButtonProps): ReactElement {
  const iconEl = isLoading ? (
    <span className={styles.spinner} aria-hidden="true" />
  ) : icon ? (
    <Icon name={icon} size={size === 'sm' ? 20 : 24} />
  ) : null;
  const label =
    iconOnly && typeof children === 'string' ? (
      <span className="visually-hidden">{children}</span>
    ) : (
      children
    );
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        styles.button,
        styles[variant],
        size === 'sm' && styles.small,
        fullWidth && styles.full,
        iconOnly && styles.iconOnly,
        className,
      )}
      disabled={disabled === true || isLoading}
      aria-busy={isLoading || undefined}
      title={iconOnly && typeof children === 'string' ? children : title}
      {...rest}
    >
      {iconPosition === 'start' && iconEl}
      {label}
      {iconPosition === 'end' && iconEl}
    </button>
  );
}
