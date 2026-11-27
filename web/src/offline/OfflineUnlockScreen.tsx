import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { AuthLayout } from '../app/AuthLayout.js';
import { Banner } from '../design/components/Banner.js';
import { Button } from '../design/components/Button.js';
import { Field } from '../design/components/Field.js';
import { useSession } from '../session/session-context.js';
import { formatSnapshotDate } from './OfflineBanner.js';
import { OfflineUnlockError } from './sync.js';

function seconds(ms: number): number {
  return Math.ceil(ms / 1000);
}

function messageFor(error: unknown): string {
  if (error instanceof OfflineUnlockError) {
    switch (error.code) {
      case 'BAD_CREDENTIALS':
        return error.waitMs > 0
          ? `Identifiant ou mot de passe incorrect. Nouvel essai possible dans ${seconds(error.waitMs)} s.`
          : 'Identifiant ou mot de passe incorrect.';
      case 'THROTTLED':
        return `Trop de tentatives. Nouvel essai possible dans ${seconds(error.waitMs)} s.`;
      case 'WIPED':
        return 'Trop de tentatives : les données hors ligne de ce poste ont été effacées.';
      case 'NO_CACHE':
        return 'Aucune donnée hors ligne n’est enregistrée sur ce poste.';
    }
  }
  return 'Déverrouillage impossible. Réessayez.';
}

/**
 * Serveur injoignable et cache chiffré présent (RT2-01) : la consultation hors ligne exige la
 * ressaisie du mot de passe, vérifié sur ce poste par le déchiffrement des données.
 */
export function OfflineUnlockScreen({
  username: lastUsername,
  fetchedAt,
}: {
  username: string;
  fetchedAt: string;
}): ReactElement {
  const { unlockOffline, retry } = useSession();
  const [username, setUsername] = useState(lastUsername);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [waitUntil, setWaitUntil] = useState(0);
  const [, setTick] = useState(0);
  const passwordRef = useRef<HTMLInputElement>(null);

  // Rafraîchit le compte à rebours du délai d'attente.
  useEffect(() => {
    if (waitUntil <= Date.now()) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [waitUntil]);
  const waiting = waitUntil > Date.now();

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!password) {
      setMissing('Saisissez votre mot de passe.');
      return passwordRef.current?.focus();
    }
    setMissing(undefined);
    setBusy(true);
    setError(null);
    try {
      await unlockOffline(username, password);
    } catch (err: unknown) {
      setPassword('');
      setError(messageFor(err));
      if (err instanceof OfflineUnlockError && err.waitMs > 0) {
        setWaitUntil(Date.now() + err.waitMs);
      }
      passwordRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const day = formatSnapshotDate(fetchedAt, Intl.DateTimeFormat().resolvedOptions().timeZone);
  return (
    <AuthLayout title="Déverrouiller la consultation hors ligne">
      <Banner tone="warning" title="Le serveur du cabinet ne répond pas">
        <p>
          Les données du {day} enregistrées sur ce poste sont chiffrées. Saisissez votre mot de
          passe pour les consulter en lecture seule.
        </p>
      </Banner>
      {error && (
        <Banner tone="danger" live="assertive" title="Déverrouillage refusé">
          <p>{error}</p>
        </Banner>
      )}
      <form noValidate onSubmit={(e) => void submit(e)}>
        <Field
          label="Identifiant"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <Field
          ref={passwordRef}
          label="Mot de passe"
          name="password"
          type="password"
          revealable
          autoComplete="current-password"
          autoFocus
          required
          value={password}
          error={missing}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Button type="submit" fullWidth isLoading={busy} disabled={waiting} icon="lock">
          Déverrouiller
        </Button>
      </form>
      <Button variant="ghost" icon="history" onClick={retry}>
        Réessayer de joindre le serveur
      </Button>
    </AuthLayout>
  );
}
