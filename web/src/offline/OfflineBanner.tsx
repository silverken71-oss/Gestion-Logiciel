import type { ReactElement } from 'react';
import { localDate, localTimeOfDay } from '@gestion-stock/shared/domain/alert-rules';
import { Banner } from '../design/components/Banner.js';
import { Button } from '../design/components/Button.js';
import { useSession } from '../session/session-context.js';
import { useOffline } from './OfflineProvider.js';

/** « JJ/MM HH:MM » dans le fuseau du cabinet. */
export function formatSnapshotDate(isoInstant: string, timeZone: string): string {
  const d = new Date(isoInstant);
  const [, month, day] = localDate(d, timeZone).split('-');
  return `${day}/${month} ${localTimeOfDay(d, timeZone)}`;
}

/** Bandeau permanent hors ligne (`role="status"`, icône + texte) ; absent en ligne. */
export function OfflineBanner(): ReactElement | null {
  const { mode, record, locked } = useOffline();
  const { requestOfflineUnlock } = useSession();
  if (mode !== 'offline') return null;
  if (!record && locked) {
    return (
      <Banner tone="warning" live="polite">
        Hors ligne — les données enregistrées sur ce poste sont protégées par votre mot de passe.{' '}
        <Button variant="ghost" icon="lock" onClick={() => void requestOfflineUnlock()}>
          Déverrouiller la consultation hors ligne
        </Button>
      </Banner>
    );
  }
  return (
    <Banner tone="warning" live="polite">
      {record ? (
        <>
          Hors ligne — données du{' '}
          {formatSnapshotDate(record.meta.fetchedAt, record.snapshot.timezone)}. Consultation en
          lecture seule : les actions sont désactivées tant que le serveur ne répond pas.
        </>
      ) : (
        <>
          Hors ligne — aucune donnée enregistrée sur ce poste. Le serveur ne répond pas : vérifiez
          qu&apos;il est allumé et relié au réseau.
        </>
      )}
    </Banner>
  );
}
