import { useState, type ReactElement } from 'react';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { Field } from '../../design/components/Field.js';
import { NumberField } from '../../design/components/NumberField.js';
import { useToast } from '../../design/components/Toast.js';
import { useSession } from '../../session/session-context.js';
import { ErrorNote, QueryView } from '../common/QueryView.js';
import { useWriteGuard } from '../../offline/OfflineProvider.js';

type Settings = RouteResponse<'getSettings'>;

/** « 90, 30, 7 » → [90, 30, 7] ; `null` si la saisie est invalide. */
export function parseTiers(raw: string): number[] | null {
  const parts = raw.split(/[,;\s]+/).filter(Boolean);
  if (parts.length < 1 || parts.length > 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > 365)) return null;
  return new Set(nums).size === nums.length ? nums : null;
}

function SettingsForm({ initial }: { initial: Settings }): ReactElement {
  const guard = useWriteGuard();
  const api = useApi();
  const toast = useToast();
  const { refresh } = useSession();
  const [cabinetName, setCabinetName] = useState(initial.cabinetName);
  const [timezone, setTimezone] = useState(initial.timezone);
  const [tiers, setTiers] = useState(initial.expiryTiers.join(', '));
  const [kitDays, setKitDays] = useState<number | null>(initial.defaultKitPeriodDays);
  const [idle, setIdle] = useState<number | null>(initial.sessionIdleMinutes);
  const [recompute, setRecompute] = useState(initial.recomputeTime);
  const [retention, setRetention] = useState<number | null>(initial.auditRetentionYears);
  const [sound, setSound] = useState(initial.soundFeedback);
  const [offline, setOffline] = useState(initial.offlineEnabled);
  const [tiersError, setTiersError] = useState<string | null>(null);

  const save = useMutation(() =>
    api.call('updateSettings', {
      body: {
        cabinetName: cabinetName.trim(),
        timezone: timezone.trim(),
        expiryTiers: parseTiers(tiers) ?? initial.expiryTiers,
        defaultKitPeriodDays: kitDays ?? initial.defaultKitPeriodDays,
        sessionIdleMinutes: idle ?? initial.sessionIdleMinutes,
        recomputeTime: recompute.trim(),
        auditRetentionYears: retention ?? initial.auditRetentionYears,
        soundFeedback: sound,
        offlineEnabled: offline,
      },
    }),
  );

  const submit = async (): Promise<void> => {
    if (!parseTiers(tiers)) {
      setTiersError(
        'Saisissez de 1 à 4 nombres de jours différents, séparés par des virgules (par exemple 90, 30, 7).',
      );
      return;
    }
    setTiersError(null);
    if (await save.run()) {
      toast.show({ title: 'Paramètres enregistrés' });
      void refresh();
    }
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Card title="Cabinet">
        <Field
          label="Nom du cabinet"
          required
          maxLength={100}
          value={cabinetName}
          error={save.error?.fieldError('cabinetName')}
          onChange={(e) => setCabinetName(e.target.value)}
        />
        <Field
          label="Fuseau horaire"
          hint="Par exemple Europe/Paris."
          value={timezone}
          error={save.error?.fieldError('timezone')}
          onChange={(e) => setTimezone(e.target.value)}
        />
        <NumberField
          label="Délai d’inactivité avant déconnexion (minutes)"
          min={5}
          max={240}
          value={idle}
          onChange={setIdle}
        />
      </Card>
      <Card title="Alertes">
        <Field
          label="Paliers d’alerte de péremption (jours)"
          hint="Une alerte apparaît quand un lot approche de sa péremption à ces échéances."
          value={tiers}
          error={tiersError ?? save.error?.fieldError('expiryTiers')}
          onChange={(e) => setTiers(e.target.value)}
        />
        <NumberField
          label="Contrôle des trousses : périodicité par défaut (jours)"
          min={1}
          max={365}
          value={kitDays}
          onChange={setKitDays}
        />
        <Field
          label="Heure du recalcul quotidien des alertes"
          hint="Format HH:MM."
          value={recompute}
          error={save.error?.fieldError('recomputeTime')}
          onChange={(e) => setRecompute(e.target.value)}
        />
      </Card>
      <Card title="Confort et données">
        <Checkbox
          label="Signal sonore à chaque scan"
          checked={sound}
          onChange={(e) => setSound(e.target.checked)}
        />
        <Checkbox
          label="Autoriser la consultation hors connexion"
          checked={offline}
          onChange={(e) => setOffline(e.target.checked)}
        />
        <NumberField
          label="Conservation du journal d’audit (années)"
          min={1}
          max={30}
          value={retention}
          onChange={setRetention}
        />
      </Card>
      <ErrorNote error={save.error} title="Paramètres non enregistrés" />
      <Button
        disabled={guard.disabled}
        title={guard.reason}
        type="submit"
        icon="check"
        isLoading={save.isPending}
      >
        Enregistrer les paramètres
      </Button>
    </form>
  );
}

/** Paramètres généraux et d'alerte (administrateur). */
export function SettingsPage(): ReactElement {
  usePageTitle('Paramètres');
  const query = useApiQuery('getSettings');
  return (
    <>
      <PageHeader title="Paramètres" intro="Réglages du cabinet et des alertes." />
      <QueryView query={query}>{(s) => <SettingsForm initial={s} />}</QueryView>
    </>
  );
}
