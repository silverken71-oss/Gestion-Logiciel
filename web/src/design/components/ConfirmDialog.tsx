import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Button } from './Button.js';
import { Dialog } from './Dialog.js';
import styles from './Field.module.css';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  /** Conséquence en clair (« Le mouvement sera annulé et le stock rétabli. »). */
  message: ReactNode;
  /** Verbe explicite (« Annuler la sortie »), jamais « OK ». */
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
  /** Peut être asynchrone : le bouton passe en attente, la boîte reste ouverte en cas d'erreur. */
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  /** Message d'erreur à afficher dans la boîte (échec de l'action). */
  error?: string | null;
}

/**
 * Confirmation d'une action irréversible (§7). Le focus initial est sur « Annuler » :
 * une validation au clavier par réflexe ne déclenche pas l'action destructive.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Annuler',
  tone = 'default',
  onConfirm,
  onCancel,
  error,
}: ConfirmDialogProps): ReactElement {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const confirm = async (): Promise<void> => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onCancel();
      }}
      title={title}
      description={message}
      tone={tone}
      role="alertdialog"
      initialFocusRef={cancelRef}
      footer={
        <>
          <Button ref={cancelRef} variant="secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            isLoading={busy}
            onClick={() => void confirm()}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </Dialog>
  );
}
