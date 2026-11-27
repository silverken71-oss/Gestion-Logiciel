import { useRef, useState, type FormEvent, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { useApi } from '../../api/api-context.js';
import { ApiError } from '../../api/errors.js';
import { AuthLayout } from '../../app/AuthLayout.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { PageHeader } from '../../design/components/Card.js';
import { Field } from '../../design/components/Field.js';
import { useToast } from '../../design/components/Toast.js';
import { useCurrentUser, useSession } from '../../session/session-context.js';
import { newPasswordError, PASSWORD_HINT } from './password-rules.js';

interface Errors {
  current?: string;
  next?: string;
  confirm?: string;
}

function ChangePasswordForm({ forced }: { forced: boolean }): ReactElement {
  const me = useCurrentUser();
  const api = useApi();
  const { refresh, logout, offlineCache } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refs = {
    current: useRef<HTMLInputElement>(null),
    next: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
  };

  const validate = (): Errors => ({
    current: current ? undefined : 'Saisissez votre mot de passe actuel.',
    next:
      newPasswordError(next, {
        username: me.user.username,
        cabinetName: me.publicSettings.cabinetName,
      }) ?? (next === current ? 'Choisissez un mot de passe différent de l’actuel.' : undefined),
    confirm: confirm === next ? undefined : 'Les deux mots de passe ne sont pas identiques.',
  });

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const found = validate();
    setErrors(found);
    const firstInvalid = (['current', 'next', 'confirm'] as const).find((k) => found[k]);
    if (firstInvalid) return refs[firstInvalid].current?.focus();
    setBusy(true);
    setFormError(null);
    try {
      await api.call('changePassword', { body: { currentPassword: current, newPassword: next } });
      // Cache hors ligne ré-chiffré avec une clé dérivée du nouveau mot de passe (RT2-01).
      await offlineCache.rekey(me.user, next).catch(() => offlineCache.clear());
      // Session régénérée côté serveur : nouveau jeton CSRF via /auth/me.
      await refresh();
      toast.show({
        title: 'Mot de passe modifié',
        message: 'Vos autres sessions ont été fermées.',
      });
      void navigate(forced ? '/' : '/compte', { replace: true });
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'PASSWORD_POLICY') {
        setErrors({ next: err.message });
        refs.next.current?.focus();
      } else if (err instanceof ApiError && err.code === 'INVALID_CREDENTIALS') {
        setErrors({ current: 'Mot de passe actuel incorrect.' });
        refs.current.current?.focus();
      } else {
        setFormError(err instanceof ApiError ? err.message : 'Modification impossible. Réessayez.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {forced && (
        <Banner tone="info" title="Nouveau mot de passe requis">
          <p>
            Pour votre sécurité, choisissez un mot de passe personnel avant d’utiliser le logiciel.
          </p>
        </Banner>
      )}
      {formError && (
        <Banner tone="danger" live="assertive">
          <p>{formError}</p>
        </Banner>
      )}
      <form noValidate onSubmit={(e) => void submit(e)}>
        <input
          type="text"
          name="username"
          autoComplete="username"
          value={me.user.username}
          readOnly
          hidden
        />
        <Field
          ref={refs.current}
          label="Mot de passe actuel"
          type="password"
          revealable
          autoComplete="current-password"
          required
          value={current}
          error={errors.current}
          onChange={(e) => setCurrent(e.target.value)}
        />
        <Field
          ref={refs.next}
          label="Nouveau mot de passe"
          type="password"
          revealable
          autoComplete="new-password"
          required
          hint={PASSWORD_HINT}
          value={next}
          error={errors.next}
          onChange={(e) => setNext(e.target.value)}
        />
        <Field
          ref={refs.confirm}
          label="Confirmer le nouveau mot de passe"
          type="password"
          revealable
          autoComplete="new-password"
          required
          value={confirm}
          error={errors.confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        <div className="cluster">
          <Button type="submit" isLoading={busy} icon="key">
            Enregistrer le mot de passe
          </Button>
          {forced ? (
            <Button variant="ghost" icon="logout" onClick={() => void logout()}>
              Se déconnecter
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => void navigate('/compte')}>
              Annuler
            </Button>
          )}
        </div>
      </form>
    </>
  );
}

/** Changement de mot de passe : imposé (écran isolé) ou volontaire (depuis « Mon compte »). */
export function ChangePasswordPage(): ReactElement {
  const me = useCurrentUser();
  const forced = me.user.mustChangePassword;
  usePageTitle('Changer de mot de passe');
  if (forced) {
    return (
      <AuthLayout title="Changer votre mot de passe">
        <ChangePasswordForm forced />
      </AuthLayout>
    );
  }
  return (
    <>
      <PageHeader
        title="Changer de mot de passe"
        intro="Vos autres sessions ouvertes seront fermées."
      />
      <ChangePasswordForm forced={false} />
    </>
  );
}
