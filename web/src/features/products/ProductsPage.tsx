import type { ReactElement } from 'react';
import { Link } from 'react-router';
import type { ProductState } from '@gestion-stock/shared/contracts/enums';
import { useApiQuery } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Button } from '../../design/components/Button.js';
import { LinkButton } from '../../design/components/LinkButton.js';
import { PageHeader } from '../../design/components/Card.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { DataTable } from '../../design/components/DataTable.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { Field } from '../../design/components/Field.js';
import { Pagination } from '../../design/components/Pagination.js';
import { Select } from '../../design/components/Select.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { productStateStatus } from '../../design/components/status.js';
import { formatDate, formatNumber } from '../../i18n/format.js';
import common from '../common/common.module.css';
import { STATE_FILTER_LABELS, useCategories } from '../common/lookups.js';
import { useOffline, useWriteGuard } from '../../offline/OfflineProvider.js';
import { OfflineProducts } from '../common/offline-views.js';
import { LoadError } from '../common/QueryView.js';
import { formatSort, numParam, parseSort, useUrlParams } from '../common/url-state.js';

const STATES = Object.keys(STATE_FILTER_LABELS) as ProductState[];

/** Liste des produits : recherche, filtres, tri et pagination conservés dans l'adresse. */
export function ProductsPage(): ReactElement {
  usePageTitle('Produits');
  const url = useUrlParams();
  const categories = useCategories();
  const q = url.get('q');
  const state = STATES.find((s) => s === url.get('etat'));
  const sort = parseSort(url.get('tri'));
  const archived = url.get('archives') === '1';
  const off = useOffline();
  const guard = useWriteGuard();
  const list = useApiQuery(
    'listProducts',
    {
      query: {
        q: q || undefined,
        categoryId: numParam(url.get('categorie')),
        state,
        includeArchived: archived,
        sort:
          sort && ['name', 'totalQty', 'category'].includes(sort.key)
            ? formatSort(sort)
            : undefined,
        page: url.page,
        pageSize: 25,
      },
    },
    { enabled: off.mode !== 'offline' },
  );
  const filtered = Boolean(q || state || url.get('categorie') || archived);

  if (off.mode === 'offline' && off.lookup) {
    return (
      <>
        <PageHeader title="Produits" intro="Consultation hors ligne : lecture seule." />
        <OfflineProducts lookup={off.lookup} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Produits"
        intro="Tous les produits du cabinet, avec leur stock et leur état."
        actions={
          guard.disabled ? (
            <Button icon="plus" disabled title={guard.reason}>
              Nouveau produit
            </Button>
          ) : (
            <LinkButton to="/produits/nouveau" icon="plus">
              Nouveau produit
            </LinkButton>
          )
        }
      />
      <form
        role="search"
        aria-label="Filtrer les produits"
        className={common.filters}
        onSubmit={(e) => e.preventDefault()}
      >
        <Field
          type="search"
          label="Recherche"
          placeholder="Nom ou code-barres"
          value={q}
          onChange={(e) => url.set({ q: e.target.value })}
        />
        <Select
          label="Catégorie"
          placeholder="Toutes"
          value={url.get('categorie')}
          onChange={(e) => url.set({ categorie: e.target.value })}
          options={(categories.data ?? [])
            .filter((c) => !c.isArchived)
            .map((c) => ({ value: String(c.id), label: c.name }))}
        />
        <Select
          label="État"
          placeholder="Tous"
          value={state ?? ''}
          onChange={(e) => url.set({ etat: e.target.value })}
          options={STATES.map((s) => ({ value: s, label: STATE_FILTER_LABELS[s] }))}
        />
        <Checkbox
          label="Afficher les produits archivés"
          checked={archived}
          onChange={(e) => url.set({ archives: e.target.checked ? '1' : null })}
        />
      </form>
      {list.error && list.data === undefined ? (
        <LoadError error={list.error} onRetry={list.reload} />
      ) : (
        <>
          <DataTable
            caption="Liste des produits"
            isLoading={list.isLoading}
            rows={list.data?.items ?? []}
            getRowKey={(r) => r.id}
            sort={sort}
            onSortChange={(s) => url.set({ tri: formatSort(s) })}
            columns={[
              {
                key: 'name',
                header: 'Produit',
                isRowHeader: true,
                sortable: true,
                render: (r) => (
                  <Link to={`/produits/${r.id}`}>
                    {r.name}
                    {r.isArchived ? ' (archivé)' : ''}
                  </Link>
                ),
              },
              {
                key: 'category',
                header: 'Catégorie',
                sortable: true,
                render: (r) => r.category.name,
              },
              {
                key: 'totalQty',
                header: 'Stock',
                align: 'end',
                sortable: true,
                render: (r) => `${formatNumber(r.totalQty)} ${r.stockUnit}`,
              },
              {
                key: 'state',
                header: 'État',
                render: (r) => <StatusBadge status={productStateStatus(r.state)} />,
              },
              {
                key: 'nearestExpiry',
                header: 'Prochaine péremption',
                render: (r) => formatDate(r.nearestExpiry) || '—',
              },
              {
                key: 'flags',
                header: 'Particularités',
                render: (r) => (
                  <span className="cluster">
                    {r.coldChain && <StatusBadge status="cold" />}
                    {r.narcotic && <StatusBadge status="narcotic" />}
                    {!r.coldChain && !r.narcotic && '—'}
                  </span>
                ),
              },
            ]}
            empty={
              <EmptyState
                title={filtered ? 'Aucun produit ne correspond' : 'Aucun produit pour l’instant'}
                description={
                  filtered
                    ? 'Modifiez ou retirez les filtres.'
                    : 'Créez votre premier produit, ou demandez à un administrateur d’importer un fichier.'
                }
                action={
                  filtered ? (
                    <Button
                      variant="secondary"
                      onClick={() =>
                        url.set({ q: null, etat: null, categorie: null, archives: null })
                      }
                    >
                      Effacer les filtres
                    </Button>
                  ) : (
                    <Link to="/produits/nouveau">Créer un produit</Link>
                  )
                }
              />
            }
          />
          {list.data && list.data.total > 0 && (
            <Pagination
              page={list.data.page}
              pageSize={list.data.pageSize}
              total={list.data.total}
              itemLabel="produits"
              onPageChange={url.setPage}
            />
          )}
        </>
      )}
    </>
  );
}
