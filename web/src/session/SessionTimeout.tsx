import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Button } from '../design/components/Button.js';
import { Dialog } from '../design/components/Dialog.js';
import { formatCountdown } from '../i18n/format.js';
import { useSession } from './session-context.js';

/** Avertissement 2 minutes avant l'expiration par inactivité (§5.3, WCAG 2.2.1). */
export const WARNING_BEFORE_SEC = 120;

/** Secondes restantes avant expiration à l'instant `now`. */
export function secondsLeft(lastActivity: number, idleTimeoutSec: number, now: number): number {
  return Math.ceil((lastActivity + idleTimeoutSec * 1000 - now) / 1000);
}

/**
 * Surveille l'inactivité serveur : propose « Rester connecté » avant l'échéance, puis termine
 * la session localement (le serveur l'a expirée de son côté).
 */
export function SessionTimeout({
  now = Date.now,
  tickMs = 1000,
}: {
  now?: () => number;
  /** Période de vérification (tests : plus courte). */
  tickMs?: number;
}): ReactElement | null {
  const session = useSession();
  const { state, activity, refresh, expire, logout } = session;
  const idle = state.status === 'authenticated' ? state.me.idleTimeoutSec : null;
  const [left, setLeft] = useState<number | null>(null);
  const [extending, setExtending] = useState(false);
  const stayRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (idle === null) {
      setLeft(null);
      return;
    }
    const tick = (): void => {
      const remaining = secondsLeft(activity.lastActivity, idle, now());
      if (remaining <= 0) {
        setLeft(null);
        expire();
      } else {
        setLeft(remaining);
      }
    };
    tick();
    const timer = setInterval(tick, tickMs);
    const off = activity.subscribe(tick);
    return () => {
      clearInterval(timer);
      off();
    };
  }, [idle, activity, expire, now, tickMs]);

  if (idle === null || left === null || left > WARNING_BEFORE_SEC) return null;

  const stay = async (): Promise<void> => {
    setExtending(true);
    try {
      await refresh();
    } finally {
      setExtending(false);
    }
  };
  // Annonce limitée aux paliers (pas une annonce par seconde pour les lecteurs d'écran).
  const announced = left > 60 ? '2 minutes' : left > 30 ? '1 minute' : '30 secondes';
  return (
    <Dialog
      open
      onClose={() => void stay()}
      title="Votre session va bientôt expirer"
      role="alertdialog"
      initialFocusRef={stayRef}
      hideCloseButton
      description={
        <p>
          Sans action de votre part, vous serez déconnecté dans{' '}
          <strong aria-hidden="true">{formatCountdown(left)}</strong>
          <span className="visually-hidden">moins de {announced}</span>. Les informations non
          enregistrées seraient perdues.
        </p>
      }
      footer={
        <>
          <Button variant="secondary" icon="logout" onClick={() => void logout()}>
            Se déconnecter
          </Button>
          <Button ref={stayRef} isLoading={extending} onClick={() => void stay()}>
            Rester connecté
          </Button>
        </>
      }
    />
  );
}
