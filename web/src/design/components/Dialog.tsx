import { useEffect, useId, useRef, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Button } from './Button.js';
import { cx } from './cx.js';
import styles from './Dialog.module.css';

export interface DialogProps {
  open: boolean;
  /** Appelé sur Échap, bouton Fermer ou demande de fermeture du navigateur. */
  onClose: () => void;
  title: string;
  /** Texte d'introduction relié par `aria-describedby`. */
  description?: ReactNode;
  children?: ReactNode;
  /** Boutons d'action (l'action principale en dernier). */
  footer?: ReactNode;
  tone?: 'default' | 'danger';
  /** Élément à focaliser à l'ouverture (sinon le premier élément focalisable). */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Masque le bouton « Fermer » de l'en-tête (ex. confirmation qui doit être tranchée). */
  hideCloseButton?: boolean;
  role?: 'dialog' | 'alertdialog';
}

/**
 * Boîte de dialogue modale sur `<dialog>` natif (`showModal`) : piège de focus, Échap,
 * arrière-plan inerte ; le focus revient à l'élément d'origine à la fermeture.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  tone = 'default',
  initialFocusRef,
  hideCloseButton = false,
  role = 'dialog',
}: DialogProps): ReactElement {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    (initialFocusRef?.current ?? dialog.querySelector<HTMLElement>('[data-autofocus]'))?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (opener?.isConnected) opener.focus();
    };
  }, [open, initialFocusRef]);

  return (
    <dialog
      ref={ref}
      className={cx(styles.dialog, tone === 'danger' && styles.danger)}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      role={role === 'alertdialog' ? 'alertdialog' : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onCloseRef.current();
      }}
    >
      {open && (
        <div className={styles.inner}>
          <div className={styles.header}>
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
            {!hideCloseButton && (
              <Button variant="ghost" icon="close" iconOnly onClick={() => onCloseRef.current()}>
                Fermer
              </Button>
            )}
          </div>
          <div className={styles.body}>
            {description && <div id={descId}>{description}</div>}
            {children}
          </div>
          {footer && <div className={styles.footer}>{footer}</div>}
        </div>
      )}
    </dialog>
  );
}
