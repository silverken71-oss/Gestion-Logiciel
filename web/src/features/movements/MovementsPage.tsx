import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { MOVEMENT_TYPES } from '@gestion-stock/shared/contracts/enums';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Button } from '../../design/components/Button.js';
import { PageHeader } from '../../design/components/Card.js';
import { DataTable } from '../../design/components/DataTable.js';
import { DateField } from '../../design/components/DateField.js';
import { Dialog } from '../../design/components/Dialog.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { Pagination } from '../../design/components/Pagination.js';
import { Select } from '../../design/components/Select.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { TextAreaField } from '../../design/components/TextAreaField.js';
import { useToast } from '../../design/components/Toast.js';
import { formatDate, formatDateTime } from '../../i18n/format.js';
import { useCurrentUser } from '../../session/session-context.js';
import { useOffline, useWriteGuard } from '../../offline/OfflineProvider.js';
import common from '../common/common.module.css';
import { MOVEMENT_TYPE_LABELS, REASON_LABELS, useLocationOptions } from '../common/lookups.js';
import { ErrorNote, LoadError } from '../common/QueryView.js';
import { numParam, useUrlParams } from '../common/url-state.js';

type Movement = RouteResponse<'listMovements'>['items'][number];
const DAY_MS = 86_400_000;

/** Mouvements : historique filtrable et annulation (auteur sous 24 h, sinon administrateur). */
export function MovementsPage(): ReactElement {
  usePageTitle('Mouvements');
  const api = useApi();
  const toast = useToast();
  const guard = useWriteGuard();
  const { refresh } = useOffline();
  const me = useCurrentUser();
  const url = useUrlParams();
  const { options: locationOpts } = useLocationOptions();
  const type = MOVEMENT_TYPES.find((t) => t === url.get('type'));
  const productId = numParam(url.get('produit'));
  const list = useApiQuery('listMovements', {
    query: {
      productId,
      locationId: numParam(url.get('emplacement')),
      type,
      from: url.get('du') || undefined,
      to: url.get('au') || undefined,
      sort: '-createdAt',
      page: url.page,
      pageSize: 25,
    },
  });
  const [target, setTarget] = useState<Movement | null>(null);
  const [note, setNote] = useState('');
  const cancel = useMutation(() =>
    api.call('cancelMovement', { params: { id: target!.id }, body: { note: note.trim() } }),
  );

  const canCancel = (m: Movement): boolean => {
    if (m.type === 'ANNULATION' || m.cancelledByMovementId !== null) return false;
    if (me.user.role === 'admin') return true;
    return m.user.id === me.user.id && Date.now() - new Date(m.createdAt).getTime() < DAY_MS;
  };

  return (
    <>
      <PageHeader
        title="Mouvements"
        intro="Toutes les entrées, sorties et transferts, du plus récent au plus ancien."
      />
      <form
        role="search"
        aria-label="Filtrer les mouvements"
        className={common.filters}
        onSubmit={(e) => e.preventDefault()}
      >
        <Select
          label="Type"
          placeholder="Tous"
          value={type ?? ''}
          onChange={(e) => url.set({ type: e.target.value })}
          options={MOVEMENT_TYPES.map((t) => ({ value: t, label: MOVEMENT_TYPE_LABELS[t] }))}
        />
        <Select
          label="Emplacement"
          placeholder="Tous"
          value={url.get('emplacement')}
          onChange={(e) => url.set({ emplacement: e.target.value })}
          options={locationOpts}
        />
        <DateField
          label="Du"
          hint={undefined}
          value={url.get('du') || null}
          onChange={(v) => url.set({ du: v })}
        />
        <DateField
          label="Au"
          hint={undefined}
          value={url.get('au') || null}
          onChange={(v) => url.set({ au: v })}
        />
      </form>
      {productId !== undefined && (
        <p className="cluster">
          Filtré sur un seul produit.{' '}
          <Button variant="secondary" size="sm" onClick={() => url.set({ produit: null })}>
            Voir tous les produits
          </Button>
        </p>
      )}
      {list.error && list.data === undefined ? (
        <LoadError error={list.error} onRetry={list.reload} />
      ) : (
        <>
          <DataTable
            caption="Historique des mouvements"
            isLoading={list.isLoading}
            rows={list.data?.items ?? []}
            getRowKey={(m) => m.id}
            columns={[
              {
                key: 'createdAt',
                header: 'Date',
                isRowHeader: true,
                render: (m) => formatDateTime(m.createdAt, me.publicSettings.timezone),
              },
              {
                key: 'type',
                header: 'Opération',
                render: (m) => (
                  <span className="cluster">
                    <StatusBadge
                      status={m.type === 'ENTREE' ? 'ok' : m.type === 'SORTIE' ? 'low' : 'info'}
                      label={MOVEMENT_TYPE_LABELS[m.type]}
                    />
                    {m.cancelledByMovementId !== null && (
                      <StatusBadge status="neutral" label="Annulé" />
                    )}
                    {m.fefoOverride && <StatusBadge status="warning" label="Dérogation FEFO" />}
                  </span>
                ),
              },
              {
                key: 'product',
                header: 'Produit',
                render: (m) => <Link to={`/produits/${m.product.id}`}>{m.product.name}</Link>,
              },
              {
                key: 'lot',
                header: 'Lot',
                render: (m) =>
                  `${m.lot.lotNumber || '—'}${m.lot.expiryDate ? ` (${formatDate(m.lot.expiryDate)})` : ''}`,
              },
              { key: 'quantity', header: 'Quantité', align: 'end', render: (m) => m.quantity },
              {
                key: 'where',
                header: 'Emplacement',
                render: (m) =>
                  m.fromLocation && m.toLocation
                    ? `${m.fromLocation.name} → ${m.toLocation.name}`
                    : ((m.toLocation ?? m.fromLocation)?.name ?? '—'),
              },
              {
                key: 'reason',
                header: 'Motif',
                render: (m) => (m.reason ? REASON_LABELS[m.reason] : '—'),
              },
              { key: 'user', header: 'Par', render: (m) => m.user.displayName },
              { key: 'note', header: 'Note', render: (m) => m.note ?? '' },
            ]}
            rowActions={(m) =>
              canCancel(m) ? (
                <Button
                  variant="secondary"
                  size="sm"
                  icon="undo"
                  onClick={() => {
                    setTarget(m);
                    setNote('');
                    cancel.reset();
                  }}
                >
                  Annuler
                </Button>
              ) : null
            }
            empty={
              <EmptyState
                icon="history"
                title="Aucun mouvement"
                description="Aucun mouvement ne correspond à ces filtres."
              />
            }
          />
          {list.data && list.data.total > 0 && (
            <Pagination
              page={list.data.page}
              pageSize={list.data.pageSize}
              total={list.data.total}
              itemLabel="mouvements"
              onPageChange={url.setPage}
            />
          )}
        </>
      )}
      <Dialog
        open={target !== null}
        onClose={() => setTarget(null)}
        title="Annuler ce mouvement ?"
        description={
          target &&
          `Un mouvement inverse sera enregistré : ${MOVEMENT_TYPE_LABELS[target.type].toLowerCase()} de ${target.product.name}. L’historique est conservé.`
        }
        tone="danger"
        footer={
          <>
            <Button variant="secondary" onClick={() => setTarget(null)}>
              Garder le mouvement
            </Button>
            <Button
              variant="danger"
              isLoading={cancel.isPending}
              disabled={note.trim() === '' || guard.disabled}
              title={guard.reason}
              onClick={() =>
                void cancel.run().then((r) => {
                  if (r) {
                    setTarget(null);
                    toast.show({ title: 'Mouvement annulé', message: 'Le stock a été rétabli.' });
                    void refresh().catch(() => undefined);
                    list.reload();
                  }
                })
              }
            >
              Annuler le mouvement
            </Button>
          </>
        }
      >
        <ErrorNote error={cancel.error} />
        <TextAreaField
          label="Raison de l’annulation"
          required
          patientWarning
          maxLength={140}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Dialog>
    </>
  );
}
