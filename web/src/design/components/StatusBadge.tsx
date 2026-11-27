import type { ReactElement } from 'react';
import { Icon } from '../icons/Icon.js';
import { cx } from './cx.js';
import { STATUS_DEFS, type StatusKind } from './status.js';
import styles from './StatusBadge.module.css';

export interface StatusBadgeProps {
  status: StatusKind;
  /** Libellé précis (« Périme dans 6 j ») ; défaut : libellé de l'état. */
  label?: string;
  size?: 'md' | 'lg';
  className?: string;
}

/**
 * Pastille d'état : couleur + icône + texte, jamais la couleur seule (ENF-21).
 * Lisible en noir et blanc (impression) grâce au texte et à la forme de l'icône.
 */
export function StatusBadge({
  status,
  label,
  size = 'md',
  className,
}: StatusBadgeProps): ReactElement {
  const def = STATUS_DEFS[status];
  return (
    <span className={cx(styles.badge, styles[status], size === 'lg' && styles.large, className)}>
      <Icon name={def.icon} size={size === 'lg' ? 22 : 18} />
      <span>{label ?? def.label}</span>
    </span>
  );
}
