import { useState, type ReactElement } from 'react';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { Field } from '../../design/components/Field.js';
import { NumberField } from '../../design/components/NumberField.js';
import { Select } from '../../design/components/Select.js';
import { TextAreaField } from '../../design/components/TextAreaField.js';
import { useToast } from '../../design/components/Toast.js';
import { formatDateTime } from '../../i18n/format.js';
import { ErrorNote, QueryView } from '../common/QueryView.js';
import { useWriteGuard } from '../../offline/OfflineProvider.js';

type EmailSettings = RouteResponse<'getEmailSettings'>;

function splitRecipients(raw: string): string[] {
  return raw
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function EmailForm({
  initial,
  reload,
}: {
  initial: EmailSettings;
  reload: () => void;
}): ReactElement {
  const guard = useWriteGuard();
  const api = useApi();
  const toast = useToast();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [host, setHost] = useState(initial.host);
  const [port, setPort] = useState<number | null>(initial.port);
  const [security, setSecurity] = useState<'tls' | 'starttls'>(initial.security);
  const [username, setUsername] = useState(initial.username);
  const [password, setPassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [from, setFrom] = useState(initial.from);
  const [recipients, setRecipients] = useState(initial.recipients.join('\n'));
  const [sendTime, setSendTime] = useState(initial.sendTime);
  const [testTo, setTestTo] = useState('');

  const save = useMutation(() =>
    api.call('putEmailSettings', {
      body: {
        enabled,
        host: host.trim(),
        port: port ?? initial.port,
        security,
        username: username.trim(),
        ...(clearPassword ? { password: null } : password ? { password } : {}),
        from: from.trim(),
        recipients: splitRecipients(recipients),
        sendTime: sendTime.trim(),
      },
    }),
  );
  const [testResult, setTestResult] = useState<RouteResponse<'testEmail'> | null>(null);
  const test = useMutation(async () => {
    setTestResult(null);
    const r = await api.call('testEmail', { body: testTo.trim() ? { to: testTo.trim() } : {} });
    setTestResult(r);
    return r;
  });

  return (
    <>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save.run().then((r) => {
            if (r) {
              setPassword('');
              setClearPassword(false);
              toast.show({ title: 'Paramètres e-mail enregistrés' });
              reload();
            }
          });
        }}
      >
        <Card title="Récapitulatif quotidien par e-mail">
          <Checkbox
            label="Envoyer le récapitulatif par e-mail"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <TextAreaField
            label="Destinataires"
            hint="Une adresse par ligne, 5 au maximum."
            value={recipients}
            rows={3}
            error={save.error?.fieldError('recipients')}
            onChange={(e) => setRecipients(e.target.value)}
          />
          <Field
            label="Adresse d’expédition"
            type="email"
            value={from}
            error={save.error?.fieldError('from')}
            onChange={(e) => setFrom(e.target.value)}
          />
          <Field
            label="Heure d’envoi"
            hint="Format HH:MM."
            value={sendTime}
            error={save.error?.fieldError('sendTime')}
            onChange={(e) => setSendTime(e.target.value)}
          />
        </Card>
        <Card title="Serveur d’envoi (SMTP)">
          <Field
            label="Serveur"
            value={host}
            error={save.error?.fieldError('host')}
            onChange={(e) => setHost(e.target.value)}
            autoComplete="off"
          />
          <NumberField label="Port" min={1} max={65535} value={port} onChange={setPort} />
          <Select
            label="Sécurité"
            value={security}
            onChange={(e) => setSecurity(e.target.value as 'tls' | 'starttls')}
            options={[
              { value: 'tls', label: 'TLS (port 465 en général)' },
              { value: 'starttls', label: 'STARTTLS (port 587 en général)' },
            ]}
          />
          <Field
            label="Identifiant"
            value={username}
            autoComplete="off"
            onChange={(e) => setUsername(e.target.value)}
          />
          <Field
            label="Mot de passe"
            type="password"
            revealable
            autoComplete="new-password"
            hint={
              initial.hasPassword
                ? 'Un mot de passe est enregistré. Laissez vide pour le conserver.'
                : 'Aucun mot de passe enregistré.'
            }
            value={password}
            disabled={clearPassword}
            onChange={(e) => setPassword(e.target.value)}
          />
          {initial.hasPassword && (
            <Checkbox
              label="Effacer le mot de passe enregistré"
              checked={clearPassword}
              onChange={(e) => setClearPassword(e.target.checked)}
            />
          )}
        </Card>
        <ErrorNote error={save.error} title="Paramètres non enregistrés" />
        <Button
          disabled={guard.disabled}
          title={guard.reason}
          type="submit"
          icon="check"
          isLoading={save.isPending}
        >
          Enregistrer
        </Button>
      </form>

      <Card title="Envoyer un message d’essai">
        <p className="text-muted">
          Enregistrez d’abord vos paramètres : l’essai utilise les paramètres enregistrés.
        </p>
        <Field
          label="Adresse de test (facultatif)"
          hint="Par défaut, le premier destinataire."
          type="email"
          value={testTo}
          onChange={(e) => setTestTo(e.target.value)}
        />
        <ErrorNote error={test.error} title="Essai impossible" />
        <Button
          disabled={guard.disabled}
          title={guard.reason}
          variant="secondary"
          icon="bell"
          isLoading={test.isPending}
          onClick={() => void test.run()}
        >
          Envoyer un message d’essai
        </Button>
        {testResult && (
          <Banner
            tone={testResult.ok ? 'success' : 'danger'}
            title={testResult.ok ? 'Message envoyé' : 'Échec de l’envoi'}
            live="polite"
          >
            <p>{testResult.message}</p>
          </Banner>
        )}
      </Card>
      <Card title="Dernier envoi">
        <p>
          {initial.lastSentAt
            ? `Dernier envoi réussi : ${formatDateTime(initial.lastSentAt)}.`
            : 'Aucun envoi pour l’instant.'}
        </p>
        {initial.lastError && (
          <Banner tone="warning" title="Dernière erreur">
            <p>{initial.lastError}</p>
          </Banner>
        )}
      </Card>
    </>
  );
}

/** Paramètres d'e-mail (administrateur). */
export function EmailPage(): ReactElement {
  usePageTitle('E-mail');
  const query = useApiQuery('getEmailSettings');
  return (
    <>
      <PageHeader
        title="E-mail"
        intro="Recevez chaque matin un récapitulatif des alertes du stock."
      />
      <QueryView query={query}>{(s) => <EmailForm initial={s} reload={query.reload} />}</QueryView>
    </>
  );
}
