import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { Link, useNavigate } from 'react-router';
import { useApi } from '../../api/api-context.js';
import { ApiError } from '../../api/errors.js';
import { AuthLayout } from '../../app/AuthLayout.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { Field } from '../../design/components/Field.js';
import { Select } from '../../design/components/Select.js';
import { Stepper } from '../../design/components/Stepper.js';
import { useSession } from '../../session/session-context.js';
import { PASSWORD_HINT } from '../auth/password-rules.js';
import { RecoveryCodeStep } from './RecoveryCodeStep.js';
import {
  emptySetupForm,
  isLoopbackHost,
  mapServerFields,
  normalizeSetupToken,
  timezoneOptions,
  validateStep,
  type SetupErrors,
  type SetupField,
  type SetupForm,
} from './setup-form.js';
import styles from './SetupWizard.module.css';

export const SETUP_STEPS = [
  'Compte administrateur',
  'Cabinet',
  'Emplacements',
  'Code de récupération',
] as const;

/**
 * Assistant de premier démarrage (§7.2, EF-95, ENF-06) : 4 étapes, aucune donnée envoyée
 * avant la 3e. Le jeton d'installation n'est demandé que depuis un autre poste que le serveur.
 */
export function SetupWizard(): ReactElement {
  const api = useApi();
  const { state, refresh } = useSession();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<SetupForm>(emptySetupForm);
  const [errors, setErrors] = useState<SetupErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [alreadyDone, setAlreadyDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);
  const needsToken = !isLoopbackHost(window.location.hostname);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [step]);

  // Installation déjà faite (autre onglet, autre poste) et pas en cours ici : vers la connexion.
  useEffect(() => {
    if (recoveryCode !== null || busy) return;
    if (state.status === 'authenticated') void navigate('/', { replace: true });
    else if (state.status === 'anonymous') setAlreadyDone(true);
  }, [state.status, recoveryCode, busy, navigate]);

  const set = <K extends keyof SetupForm>(key: K, value: SetupForm[K]): void => {
    setForm((f) => ({ ...f, [key]: value }));
  };

  const focusField = (field: SetupField): void => {
    document.getElementById(`setup-${field}`)?.focus();
  };

  const next = (e: FormEvent): void => {
    e.preventDefault();
    const found = validateStep(step, form, needsToken);
    setErrors(found);
    const first = Object.keys(found)[0] as SetupField | undefined;
    if (first) return focusField(first);
    if (step < 2) return setStep(step + 1);
    void submit();
  };

  const submit = async (): Promise<void> => {
    setBusy(true);
    setFormError(null);
    try {
      const result = await api.call('setup', {
        body: {
          ...(needsToken ? { setupToken: normalizeSetupToken(form.setupToken) } : {}),
          admin: {
            username: form.username.trim(),
            displayName: form.displayName.trim(),
            password: form.password,
          },
          cabinetName: form.cabinetName.trim(),
          timezone: form.timezone,
          createDefaultLocations: form.createDefaultLocations,
        },
      });
      setRecoveryCode(result.recoveryCode);
      setStep(3);
    } catch (err: unknown) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleError = (err: unknown): void => {
    if (!(err instanceof ApiError)) return setFormError('Installation impossible. Réessayez.');
    if (err.code === 'SETUP_ALREADY_DONE') return setAlreadyDone(true);
    const mapped =
      err.code === 'SETUP_TOKEN_INVALID'
        ? { step: 0, errors: { setupToken: 'Jeton incorrect : recopiez-le exactement.' } }
        : err.code === 'PASSWORD_POLICY'
          ? { step: 0, errors: { password: err.message } }
          : mapServerFields(err.fields);
    if (mapped) {
      setErrors(mapped.errors);
      setStep(mapped.step);
      setFormError(err.code === 'VALIDATION_ERROR' ? err.message : null);
      const first = Object.keys(mapped.errors)[0] as SetupField | undefined;
      if (first) setTimeout(() => focusField(first), 0);
    } else {
      setFormError(err.message);
    }
  };

  const finish = async (): Promise<void> => {
    await refresh();
    void navigate('/', { replace: true });
  };

  if (alreadyDone) {
    return (
      <AuthLayout title="Installation déjà effectuée">
        <Banner tone="info">
          <p>Le logiciel est déjà installé sur ce serveur. Connectez-vous avec votre compte.</p>
        </Banner>
        <Link to="/connexion">Aller à la connexion</Link>
      </AuthLayout>
    );
  }

  const fieldProps = (field: SetupField) => ({ id: `setup-${field}`, error: errors[field] });
  return (
    <AuthLayout title="Installation du logiciel" width="wide">
      <Stepper steps={SETUP_STEPS} current={step} label="Étapes de l’installation" />
      <h2 ref={headingRef} tabIndex={-1} className={styles.stepTitle}>
        {SETUP_STEPS[step]}
      </h2>
      {formError && (
        <Banner tone="danger" live="assertive">
          <p>{formError}</p>
        </Banner>
      )}
      {step === 3 && recoveryCode ? (
        <RecoveryCodeStep code={recoveryCode} onFinish={finish} />
      ) : (
        <form noValidate onSubmit={next}>
          {step === 0 && (
            <>
              <p>Ce premier compte pourra tout faire, y compris créer les comptes de l’équipe.</p>
              {needsToken && (
                <Field
                  {...fieldProps('setupToken')}
                  label="Jeton d’installation"
                  hint="Affiché à la fin de l’installation sur l’ordinateur serveur (ou par la commande « gestion-stock print-setup-token »). Il empêche un autre poste du réseau de prendre la main."
                  required
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="characters"
                  className={styles.mono}
                  value={form.setupToken}
                  onChange={(e) => set('setupToken', e.target.value)}
                />
              )}
              <Field
                {...fieldProps('displayName')}
                label="Votre nom"
                hint="Tel qu’il apparaîtra dans l’historique, par exemple « Dr Martin »."
                required
                autoComplete="name"
                value={form.displayName}
                onChange={(e) => set('displayName', e.target.value)}
              />
              <Field
                {...fieldProps('username')}
                label="Identifiant de connexion"
                hint="3 caractères minimum : lettres, chiffres, point, tiret, arobase. Par exemple « dr.martin »."
                required
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={form.username}
                onChange={(e) => set('username', e.target.value)}
              />
              <Field
                {...fieldProps('password')}
                label="Mot de passe"
                type="password"
                revealable
                hint={PASSWORD_HINT}
                required
                autoComplete="new-password"
                value={form.password}
                onChange={(e) => set('password', e.target.value)}
              />
              <Field
                {...fieldProps('passwordConfirm')}
                label="Confirmer le mot de passe"
                type="password"
                revealable
                required
                autoComplete="new-password"
                value={form.passwordConfirm}
                onChange={(e) => set('passwordConfirm', e.target.value)}
              />
            </>
          )}
          {step === 1 && (
            <>
              <Field
                {...fieldProps('cabinetName')}
                label="Nom du cabinet"
                hint="Affiché en haut de chaque écran et dans les exports."
                required
                autoComplete="organization"
                value={form.cabinetName}
                onChange={(e) => set('cabinetName', e.target.value)}
              />
              <Select
                {...fieldProps('timezone')}
                label="Fuseau horaire"
                hint="Sert à calculer les dates de péremption au bon jour."
                required
                options={timezoneOptions()}
                value={form.timezone}
                onChange={(e) => set('timezone', e.target.value)}
              />
            </>
          )}
          {step === 2 && (
            <>
              <Checkbox
                label="Créer les emplacements courants"
                hint="Par exemple salle de soins, réserve, réfrigérateur et trousse d’urgence. Vous pourrez les renommer, en ajouter ou les archiver ensuite."
                checked={form.createDefaultLocations}
                onChange={(e) => set('createDefaultLocations', e.target.checked)}
              />
              <h3>Récapitulatif</h3>
              <dl className={styles.summary}>
                <dt>Administrateur</dt>
                <dd>
                  {form.displayName} (<span className="mono">{form.username}</span>)
                </dd>
                <dt>Cabinet</dt>
                <dd>{form.cabinetName}</dd>
                <dt>Fuseau horaire</dt>
                <dd>{form.timezone}</dd>
              </dl>
            </>
          )}
          <div className={styles.actions}>
            {step > 0 && (
              <Button
                variant="secondary"
                icon="chevron-left"
                onClick={() => setStep(step - 1)}
                disabled={busy}
              >
                Précédent
              </Button>
            )}
            <Button
              type="submit"
              isLoading={busy}
              icon={step === 2 ? 'check' : 'chevron-right'}
              iconPosition={step === 2 ? 'start' : 'end'}
            >
              {step === 2 ? 'Terminer l’installation' : 'Continuer'}
            </Button>
          </div>
        </form>
      )}
    </AuthLayout>
  );
}
