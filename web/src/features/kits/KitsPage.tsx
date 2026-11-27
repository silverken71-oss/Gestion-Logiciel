import type { ReactElement } from 'react';
import { useApiQuery } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { PageHeader } from '../../design/components/Card.js';
import { DataTable } from '../../design/components/DataTable.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { LinkButton } from '../../design/components/LinkButton.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { formatDateTime } from '../../i18n/format.js';
import { LOCATION_TYPE_LABELS } from '../common/lookups.js';
import { LoadError } from '../common/QueryView.js';

/** Trousses d'urgence et de visite : date du dernier contrôle, retard, accès au contrôle. */
export function KitsPage(): ReactElement {
  usePageTitle('Trousses d’urgence');
  const query = useApiQuery('listLocations', { query: { includeArchived: false } });
  const kits = (query.data ?? []).filter(
    (l) => l.type === 'trousse_urgence' || l.type === 'trousse_visite',
  );
  return (
    <>
      <PageHeader
        title="Trousses d’urgence"
        intro="Contrôlez régulièrement le contenu et les péremptions de chaque trousse."
      />
      {query.error && !query.data ? (
        <LoadError error={query.error} onRetry={query.reload} />
      ) : (
        <DataTable
          caption="Liste des trousses"
          isLoading={query.isLoading}
          rows={kits}
          getRowKey={(l) => l.id}
          columns={[
            { key: 'name', header: 'Trousse', isRowHeader: true },
            { key: 'type', header: 'Type', render: (l) => LOCATION_TYPE_LABELS[l.type] },
            {
              key: 'lastCheckAt',
              header: 'Dernier contrôle',
              render: (l) => (l.lastCheckAt ? formatDateTime(l.lastCheckAt) : 'Jamais contrôlée'),
            },
            {
              key: 'checkPeriodDays',
              header: 'Périodicité',
              render: (l) => (l.checkPeriodDays ? `${l.checkPeriodDays} jours` : '—'),
            },
            {
              key: 'overdue',
              header: 'État',
              render: (l) =>
                l.checkOverdueDays && l.checkOverdueDays > 0 ? (
                  <StatusBadge status="warning" label={`En retard de ${l.checkOverdueDays} j`} />
                ) : (
                  <StatusBadge status="ok" label="À jour" />
                ),
            },
          ]}
          rowActions={(l) => (
            <LinkButton to={`/trousses/${l.id}`} size="sm" variant="secondary">
              {`Ouvrir ${l.name}`}
            </LinkButton>
          )}
          empty={
            <EmptyState
              icon="kit"
              title="Aucune trousse"
              description="Un administrateur peut créer un emplacement de type « trousse » dans Administration, Emplacements."
            />
          }
        />
      )}
    </>
  );
}
