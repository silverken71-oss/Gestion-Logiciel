import type { ReactElement, ReactNode } from 'react';
import { Icon, type IconName } from '../icons/Icon.js';
import { Button } from './Button.js';
import { cx } from './cx.js';
import styles from './Banner.module.css';

export type BannerTone = 'info' | 'success' | 'warning' | 'danger';

const ICONS: Record<BannerTone, IconName> = {
  info: 'info',
  success: 'check-circle',
  warning: 'triangle',
  danger: 'octagon',
};
const PREFIX: Record<BannerTone, string> = {
  info: 'Information',
  success: 'Réussi',
  warning: 'Attention',
  danger: 'Important',
};

export interface BannerProps {
  tone?: BannerTone;
  title?: string;
  children?: ReactNode;
  /** Boutons ou liens d'action. */
  actions?: ReactNode;
  /**
   * Annonce aux lecteurs d'écran : `polite` (`role="status"`) ou `assertive` (`role="alert"`).
   * Par défaut, bandeau statique (non annoncé).
   */
  live?: 'polite' | 'assertive';
  onDismiss?: () => void;
  className?: string;
  id?: string;
}

/** Bandeau d'information persistant : couleur + icône + préfixe textuel. */
export function Banner({
  tone = 'info',
  title,
  children,
  actions,
  live,
  onDismiss,
  className,
  id,
}: BannerProps): ReactElement {
  const role = live === 'assertive' ? 'alert' : live === 'polite' ? 'status' : undefined;
  return (
    <div id={id} role={role} className={cx(styles.banner, styles[tone], className)}>
      <span className={styles.icon}>
        <Icon name={ICONS[tone]} size={28} />
      </span>
      <div className={styles.content}>
        {title ? (
          <strong className={styles.title}>
            <span className="visually-hidden">{PREFIX[tone]} : </span>
            {title}
          </strong>
        ) : (
          <span className="visually-hidden">{PREFIX[tone]} : </span>
        )}
        {children}
        {actions && <div className={styles.actions}>{actions}</div>}
      </div>
      {onDismiss && (
        <Button variant="ghost" size="sm" icon="close" iconOnly onClick={onDismiss}>
          Masquer ce message
        </Button>
      )}
    </div>
  );
}
