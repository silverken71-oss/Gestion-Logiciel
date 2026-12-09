import { useState, type ReactElement } from 'react';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { formatDateTime } from '../../i18n/format.js';
import { QueryView, ErrorNote } from '../common/QueryView.js';
import styles from '../products/products.module.css';
import { useWriteGuard } from '../../offline/OfflineProvider.js';

const formatSize = (bytes: number): string =>
  bytes >= 1_048_576
    ? `${(bytes / 1_048_576).toFixed(1).replace('.', ',')} Mo`
    : `${Math.max(1, Math.round(bytes / 1024))} Ko`;

/** Système : version, adresses, taille de la base, contrôle d'intégrité. */
export function SystemPage(): ReactElement {
  const guard = useWriteGuard();
  usePageTitle('Système');
  const api = useApi();
  const info = useApiQuery('systemInfo');
  const [report, setReport] = useState<RouteResponse<'systemIntegrity'> | null>(null);
  const check = useMutation(async () => {
    setReport(null);
    const r = await api.call('systemIntegrity', { timeoutMs: 120_000 });
    setReport(r);
    return r;
  });
  return (
    <>
      <PageHeader
        title="Système"
        intro="Informations techniques et contrôle de l’état de la base de données."
      />
      <QueryView query={info}>
        {(s) => (
          <>
            {s.publicExposureWarning && (
              <Banner
                tone="danger"
                title="Serveur peut-être accessible depuis Internet"
                live="polite"
              >
                <p>
                  Une adresse publique a été détectée. Ce logiciel ne doit être utilisé que sur le
                  réseau du cabinet.
                </p>
              </Banner>
            )}
            <Card title="Informations">
              <dl className={styles.facts}>
                <dt>Version</dt>
                <dd>{s.version}</dd>
                <dt>Adresses d’accès</dt>
                <dd>{s.lanUrls.length ? s.lanUrls.join(' · ') : '—'}</dd>
                <dt>Taille de la base</dt>
                <dd>{formatSize(s.databaseSizeBytes)}</dd>
                <dt>Dernière sauvegarde</dt>
                <dd>{s.lastBackupAt ? formatDateTime(s.lastBackupAt) : 'Aucune'}</dd>
                <dt>Dernier e-mail envoyé</dt>
                <dd>{s.lastEmailSentAt ? formatDateTime(s.lastEmailSentAt) : 'Aucun'}</dd>
                <dt>Empreinte du certificat</dt>
                <dd className="mono">{s.caFingerprintSha256 ?? '—'}</dd>
                <dt>Code de vérification des postes</dt>
                <dd className="mono">{s.caVerificationCode ?? '—'}</dd>
              </dl>
            </Card>
          </>
        )}
      </QueryView>
      <Card title="Contrôle d’intégrité">
        <p>
          Vérifie la base de données et la cohérence des quantités en stock. Cela peut prendre
          quelques secondes.
        </p>
        <ErrorNote error={check.error} title="Contrôle impossible" />
        <Button
          disabled={guard.disabled}
          title={guard.reason}
          icon="shield"
          isLoading={check.isPending}
          onClick={() => void check.run()}
        >
          Lancer le contrôle
        </Button>
        {report && (
          <Banner
            tone={report.ok ? 'success' : 'danger'}
            title={report.ok ? 'Aucun problème détecté' : 'Problèmes détectés'}
            live="polite"
          >
            {report.ok ? (
              <p>La base est saine et les quantités sont cohérentes.</p>
            ) : (
              <ul>
                {report.integrityCheck
                  .filter((l) => l !== 'ok')
                  .map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                {report.foreignKeyViolations > 0 && (
                  <li>{report.foreignKeyViolations} liaison(s) invalide(s).</li>
                )}
                {report.stockMismatches.map((m) => (
                  <li key={`${m.lotId}-${m.locationId}`}>
                    Lot {m.lotId}, emplacement {m.locationId} : enregistré {m.stored}, attendu{' '}
                    {m.expected}.
                  </li>
                ))}
              </ul>
            )}
          </Banner>
        )}
      </Card>
    </>
  );
}
