import { useState, type ReactElement } from 'react';
import { Link, useNavigate } from 'react-router';
import { INVENTORY_STATUSES } from '@gestion-stock/shared/contracts/enums';
import type { InventoryStatus } from '@gestion-stock/shared/contracts/enums';
import { useApi } from '../../api/api-context.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Button } from '../../design/components/Button.js';
import { PageHeader } from '../../design/components/Card.js';
import { DataTable } from '../../design/components/DataTable.js';
import { Dialog } from '../../design/components/Dialog.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { Pagination } from '../../design/components/Pagination.js';
import { Select } from '../../design/components/Select.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { formatDateTime } from '../../i18n/format.js';
import { useWriteGuard } from '../../offline/OfflineProvider.js';
import common from '../common/common.module.css';
import { locationOptions, useLocations } from '../common/lookups.js';
import { ErrorNote, LoadError } from '../common/QueryView.js';
import { useUrlParams } from '../common/url-state.js';

export const INVENTORY_STATUS_LABELS: Record<InventoryStatus, string> = {
  EN_COURS: 'En cours',
  VALIDEE: 'Validé',
  ANNULEE: 'Annulé',
};

/** Inventaires : liste, reprise d'un inventaire en cours, démarrage d'un nouveau. */
export function InventoriesPage(): ReactElement {
  usePageTitle('Inventaires');
  const api = useApi();
  const navigate = useNavigate();
  const guard = useWriteGuard();
  const url = useUrlParams();
  const status = INVENTORY_STATUSES.find((s) => s === url.get('statut'));
  const list = useApiQuery('listInventories', { query: { status, page: url.page, pageSize: 25 } });
  const locations = useLocations();
  const [open, setOpen] = useState(false);
  const [locationId, setLocationId] = useState('');
  const create = useMutation(() =>
    api.call('createInventory', { body: { locationId: locationId ? Number(locationId) : null } }),
  );

  return (
    <>
      <PageHeader
        title="Inventaires"
        intro="Comptez le stock réel d’un emplacement et corrigez les écarts."
        actions={
          <Button
            icon="plus"
            disabled={guard.disabled}
            title={guard.reason}
            onClick={() => setOpen(true)}
          >
            Nouvel inventaire
          </Button>
        }
      />
      <form
        role="search"
        aria-label="Filtrer les inventaires"
        className={common.filters}
        onSubmit={(e) => e.preventDefault()}
      >
        <Select
          label="Statut"
          placeholder="Tous"
          value={status ?? ''}
          onChange={(e) => url.set({ statut: e.target.value })}
          options={INVENTORY_STATUSES.map((s) => ({ value: s, label: INVENTORY_STATUS_LABELS[s] }))}
        />
      </form>
      {list.error && list.data === undefined ? (
        <LoadError error={list.error} onRetry={list.reload} />
      ) : (
        <>
          <DataTable
            caption="Liste des inventaires"
            isLoading={list.isLoading}
            rows={list.data?.items ?? []}
            getRowKey={(r) => r.id}
            columns={[
              {
                key: 'id',
                header: 'Inventaire',
                isRowHeader: true,
                render: (r) => (
                  <Link
                    to={`/inventaires/${r.id}`}
                  >{`n° ${r.id} — ${r.location?.name ?? 'Tout le stock'}`}</Link>
                ),
              },
              {
                key: 'status',
                header: 'Statut',
                render: (r) => (
                  <StatusBadge
                    status={
                      r.status === 'EN_COURS'
                        ? 'warning'
                        : r.status === 'VALIDEE'
                          ? 'ok'
                          : 'neutral'
                    }
                    label={INVENTORY_STATUS_LABELS[r.status]}
                  />
                ),
              },
              {
                key: 'startedAt',
                header: 'Début',
                render: (r) => `${formatDateTime(r.startedAt)} (${r.startedBy.displayName})`,
              },
              {
                key: 'countedLines',
                header: 'Lignes comptées',
                align: 'end',
                render: (r) => r.countedLines,
              },
            ]}
            empty={
              <EmptyState
                icon="clipboard"
                title="Aucun inventaire"
                description="Démarrez un inventaire pour comparer le stock réel au stock théorique."
              />
            }
          />
          {list.data && list.data.total > 0 && (
            <Pagination
              page={list.data.page}
              pageSize={list.data.pageSize}
              total={list.data.total}
              itemLabel="inventaires"
              onPageChange={url.setPage}
            />
          )}
        </>
      )}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Nouvel inventaire"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Annuler
            </Button>
            <Button
              isLoading={create.isPending}
              onClick={() =>
                void create.run().then((r) => {
                  if (r) void navigate(`/inventaires/${r.id}`);
                })
              }
            >
              Démarrer l’inventaire
            </Button>
          </>
        }
      >
        <ErrorNote error={create.error} />
        <Select
          label="Que voulez-vous compter ?"
          value={locationId}
          placeholder="Tout le stock"
          onChange={(e) => setLocationId(e.target.value)}
          options={locationOptions(locations.data)}
        />
      </Dialog>
    </>
  );
}
