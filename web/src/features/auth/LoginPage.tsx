import { useRef, useState, type FormEvent, type ReactElement } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ApiError } from '../../api/errors.js';
import { AuthLayout } from '../../app/AuthLayout.js';
import { safeReturnPath } from '../../app/guards.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Field } from '../../design/components/Field.js';
import { useSession } from '../../session/session-context.js';
import type { SessionEndReason } from '../../session/session-events.js';

interface LocationState {
  from?: string;
  reason?: SessionEndReason;
}

const REASON_MESSAGES: Partial<Record<SessionEndReason, string>> = {
  expired: 'Votre session a expiré après une période d’inactivité. Reconnectez-vous pour continuer.',
  revoked: 'Votre session a été fermée (mot de passe changé ou compte modifié). Reconnectez-vous.',
  logout: 'Vous êtes déconnecté.',
};

/** Connexion : identifiant + mot de passe, message d'erreur neutre (§5.2). */
export function LoginPage(): ReactElement {
  const { login } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const locState = (location.state ?? {}) as LocationState;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [missing, setMissing] = useState<{ username?: string; password?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const next = {
      username: username.trim() ? undefined : 'Saisissez votre identifiant.',
      password: password ? undefined : 'Saisissez votre mot de passe.',
    };
    setMissing(next);
    if (next.username) return usernameRef.current?.focus();
    if (next.password) return passwordRef.current?.focus();
    setBusy(true);
    setError(null);
    try {
      const me = await login(username.trim(), password);
      const target = me.user.mustChangePassword ? '/mot-de-passe' : safeReturnPath(locState.from);
      void navigate(target, { replace: true });
    } catch (err: unknown) {
      setPassword('');
      setError(err instanceof ApiError ? err.message : 'Connexion impossible. Réessayez.');
      passwordRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const reasonMessage = locState.reason ? REASON_MESSAGES[locState.reason] : undefined;
  return (
    <AuthLayout title="Connexion">
      {reasonMessage && !error && (
        <Banner tone={locState.reason === 'logout' ? 'success' : 'info'} live="polite">
          <p>{reasonMessage}</p>
        </Banner>
      )}
      {error && (
        <Banner tone="danger" live="assertive" title="Connexion refusée">
          <p>{error}</p>
        </Banner>
      )}
      <form noValidate onSubmit={(e) => void submit(e)}>
        <Field
          ref={usernameRef}
          label="Identifiant"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
          required
          value={username}
          error={missing.username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <Field
          ref={passwordRef}
          label="Mot de passe"
          name="password"
          type="password"
          revealable
          autoComplete="current-password"
          required
          value={password}
          error={missing.password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Button type="submit" fullWidth isLoading={busy} icon="lock">
          Se connecter
        </Button>
      </form>
      <p className="text-muted">
        Mot de passe oublié ? Demandez à l’administrateur du cabinet de le réinitialiser.
      </p>
    </AuthLayout>
  );
}
