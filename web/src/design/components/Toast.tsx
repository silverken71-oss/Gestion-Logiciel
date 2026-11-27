import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Icon, type IconName } from '../icons/Icon.js';
import { Button } from './Button.js';
import { cx } from './cx.js';
import styles from './Toast.module.css';

export type ToastTone = 'success' | 'info' | 'warning' | 'error';

export interface ToastOptions {
  tone?: ToastTone;
  title: string;
  message?: string;
  /** Action proposée (ex. « Annuler la sortie », EF-37). */
  action?: { label: string; onAction: () => void };
  /** Durée d'affichage en ms ; `0` = jusqu'à fermeture. Défaut : 8 s (14 s avec action). */
  durationMs?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
  tone: ToastTone;
}

interface ToastApi {
  show: (options: ToastOptions) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const TONE_ICON: Record<ToastTone, IconName> = {
  success: 'check-circle',
  info: 'info',
  warning: 'triangle',
  error: 'octagon',
};
const TONE_LABEL: Record<ToastTone, string> = {
  success: 'Réussi',
  info: 'Information',
  warning: 'Attention',
  error: 'Erreur',
};

/**
 * Notifications non bloquantes. Les régions `aria-live` existent dès le montage (sinon certains
 * lecteurs d'écran n'annoncent rien) : `status` (poli) et `alert` (erreurs, assertif).
 * Le minuteur se suspend au survol et au focus (WCAG 2.2.1).
 */
export function ToastProvider({ children }: { children: ReactNode }): ReactElement {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);
  const show = useCallback((options: ToastOptions) => {
    const id = nextId.current++;
    setToasts((list) => [...list.slice(-3), { ...options, tone: options.tone ?? 'success', id }]);
    return id;
  }, []);
  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);

  const polite = toasts.filter((t) => t.tone !== 'error');
  const assertive = toasts.filter((t) => t.tone === 'error');
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className={cx('no-print', styles.region)}>
        <div role="status" aria-live="polite" aria-label="Notifications" className={styles.list}>
          {polite.map((t) => (
            <ToastView key={t.id} toast={t} onDismiss={dismiss} />
          ))}
        </div>
        <div role="alert" aria-label="Erreurs" className={styles.list}>
          {assertive.map((t) => (
            <ToastView key={t.id} toast={t} onDismiss={dismiss} />
          ))}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

function ToastView({
  toast,
  onDismiss,
}: {
  toast: ToastItem;
  onDismiss: (id: number) => void;
}): ReactElement {
  const [paused, setPaused] = useState(false);
  const duration = toast.durationMs ?? (toast.action ? 14_000 : 8_000);
  useEffect(() => {
    if (paused || duration === 0) return;
    const timer = setTimeout(() => onDismiss(toast.id), duration);
    return () => clearTimeout(timer);
  }, [paused, duration, onDismiss, toast.id]);
  return (
    <div
      className={cx(styles.toast, styles[toast.tone])}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className={styles.icon}>
        <Icon name={TONE_ICON[toast.tone]} />
      </span>
      <div className={styles.content}>
        <span className="visually-hidden">{TONE_LABEL[toast.tone]} : </span>
        <strong className={styles.title}>{toast.title}</strong>
        {toast.message && <span>{toast.message}</span>}
        {toast.action && (
          <div className={styles.actions}>
            <Button
              size="sm"
              variant="secondary"
              icon="undo"
              onClick={() => {
                toast.action?.onAction();
                onDismiss(toast.id);
              }}
            >
              {toast.action.label}
            </Button>
          </div>
        )}
      </div>
      <Button size="sm" variant="ghost" icon="close" iconOnly onClick={() => onDismiss(toast.id)}>
        Fermer la notification
      </Button>
    </div>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast doit être utilisé dans <ToastProvider>');
  return ctx;
}
