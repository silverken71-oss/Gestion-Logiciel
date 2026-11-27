import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { ALERT_SEVERITIES, ALERT_TYPES } from '@gestion-stock/shared/contracts/enums';
import type { AlertSeverity, AlertType } from '@gestion-stock/shared/contracts/enums';
import { useApi } from '../../api/api-context.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Button } from '../../design/components/Button.js';
import { PageHeader } from '../../design/components/Card.js';
import { DataTable } from '../../design/components/DataTable.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { Pagination } from '../../design/components/Pagination.js';
import { Select } from '../../design/components/Select.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { alertTypeStatus, severityStatus } from '../../design/components/status.js';
import { useToast } from '../../design/components/Toast.js';
import { formatDate, formatDateTime } from '../../i18n/format.js';
import { useCurrentUser } from '../../session/session-context.js';
import { useOffline, useWriteGuard } from '../../offline/OfflineProvider.js';
import { OfflineAlerts } from '../common/offline-views.js';
import common from '../common/common.module.css';
import { ErrorNote, LoadError } from '../common/QueryView.js';
import { useUrlParams } from '../common/url-state.js';

const TYPE_LABELS: Record<AlertType, string> = {
  RUPTURE: 'Rupture',
  STOCK_BAS: 'Stock bas',
  PEREMPTION_PROCHE: 'Péremption proche',
  PERIME: 'Périmé',
  CONTROLE_TROUSSE_RETARD: 'Contrôle de trousse en retard',
  TROUSSE_INCOMPLETE: 'Trousse incomplète',
};
const SEVERITY_LABELS: Record<AlertSeverity, string> = {
  critical: 'Critique',
  warning: 'Attention',
  info: 'Information',
};

/** Alertes : ruptures, stocks bas, péremptions, trousses. Par défaut, les alertes actives. */
export function AlertsPage(): ReactElement {
  usePageTitle('Alertes');
  const api = useApi();
  const toast = useToast();
  const guard = useWriteGuard();
  const off = useOffline();
  const isAdmin = useCurrentUser().user.role === 'admin';
  const url = useUrlParams();
  const status = url.get('statut') === 'RESOLUE' ? 'RESOLUE' : 'ACTIVE';
  const type = ALERT_TYPES.find((t) => t === url.get('type'));
  const severity = ALERT_SEVERITIES.find((s) => s === url.get('gravite'));
  const list = useApiQuery(
    'listAlerts',
    { query: { status, type, severity, page: url.page, pageSize: 25 } },
    { enabled: off.mode !== 'offline' },
  );
  const recompute = useMutation(() => api.call('recomputeAlerts'));

  if (off.mode === 'offline') {
    return (
      <>
        <PageHeader title="Alertes" intro="Consultation hors ligne : lecture seule." />
        <OfflineAlerts alerts={off.alerts} lookup={off.lookup} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Alertes"
        intro="Ce qui demande votre attention : produits manquants, périmés ou à contrôler."
        actions={
          isAdmin && (
            <Button
              variant="secondary"
              icon="history"
              isLoading={recompute.isPending}
              disabled={guard.disabled}
              title={guard.reason}
              onClick={() =>
                void recompute.run().then((r) => {
                  if (r) {
                    toast.show({
                      title: 'Alertes recalculées',
                      message: `${r.created} nouvelle(s), ${r.resolved} résolue(s).`,
                    });
                    list.reload();
                  }
                })
              }
            >
              Recalculer maintenant
            </Button>
          )
        }
      />
      <ErrorNote error={recompute.error} title="Recalcul impossible" />
      <form
        role="search"
        aria-label="Filtrer les alertes"
        className={common.filters}
        onSubmit={(e) => e.preventDefault()}
      >
        <Select
          label="Statut"
          value={status}
          onChange={(e) => url.set({ statut: e.target.value === 'ACTIVE' ? null : e.target.value })}
          options={[
            { value: 'ACTIVE', label: 'Actives' },
            { value: 'RESOLUE', label: 'Résolues' },
          ]}
        />
        <Select
          label="Type"
          placeholder="Tous les types"
          value={type ?? ''}
          onChange={(e) => url.set({ type: e.target.value })}
          options={ALERT_TYPES.map((t) => ({ value: t, label: TYPE_LABELS[t] }))}
        />
        <Select
          label="Gravité"
          placeholder="Toutes"
          value={severity ?? ''}
          onChange={(e) => url.set({ gravite: e.target.value })}
          options={ALERT_SEVERITIES.map((s) => ({ value: s, label: SEVERITY_LABELS[s] }))}
        />
      </form>
      {list.error && list.data === undefined ? (
        <LoadError error={list.error} onRetry={list.reload} />
      ) : (
        <>
          <DataTable
            caption="Liste des alertes"
            isLoading={list.isLoading}
            rows={list.data?.items ?? []}
            getRowKey={(r) => r.id}
            columns={[
              {
                key: 'type',
                header: 'Alerte',
                isRowHeader: true,
                render: (r) => {
                  const t = alertTypeStatus(r.type);
                  return (
                    <span className="cluster">
                      <StatusBadge status={t.kind} label={t.label} />
                      <StatusBadge
                        status={severityStatus(r.severity).kind}
                        label={severityStatus(r.severity).label}
                      />
                    </span>
                  );
                },
              },
              {
                key: 'product',
                header: 'Produit',
                render: (r) =>
                  r.product ? (
                    <Link to={`/produits/${r.product.id}`}>{r.product.name}</Link>
                  ) : r.location ? (
                    r.location.name
                  ) : (
                    '—'
                  ),
              },
              {
                key: 'lot',
                header: 'Détail',
                render: (r) => (
                  <span>
                    {r.lot
                      ? `Lot ${r.lot.lotNumber || '—'}${r.lot.expiryDate ? `, péremption ${formatDate(r.lot.expiryDate)}` : ''}`
                      : ''}
                    {r.tierDays ? ` (palier ${r.tierDays} j)` : ''}
                    {r.location && r.product ? ` · ${r.location.name}` : ''}
                  </span>
                ),
              },
              { key: 'since', header: 'Depuis', render: (r) => formatDateTime(r.firstDetectedAt) },
            ]}
            empty={
              <EmptyState
                icon="check-circle"
                title={status === 'ACTIVE' ? 'Aucune alerte active' : 'Aucune alerte résolue'}
                description={
                  status === 'ACTIVE'
                    ? 'Tout est en ordre : rien ne demande votre attention.'
                    : 'Les alertes résolues apparaîtront ici.'
                }
              />
            }
          />
          {list.data && list.data.total > 0 && (
            <Pagination
              page={list.data.page}
              pageSize={list.data.pageSize}
              total={list.data.total}
              itemLabel="alertes"
              onPageChange={url.setPage}
            />
          )}
        </>
      )}
    </>
  );
}
