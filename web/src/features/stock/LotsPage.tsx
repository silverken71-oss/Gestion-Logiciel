import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { useApiQuery } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { PageHeader } from '../../design/components/Card.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { DataTable } from '../../design/components/DataTable.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { Pagination } from '../../design/components/Pagination.js';
import { Select } from '../../design/components/Select.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { expiryLabel } from '../../design/components/status.js';
import { formatDate, formatNumber } from '../../i18n/format.js';
import common from '../common/common.module.css';
import { todayIso } from '../common/helpers.js';
import { useCategories, useLocationOptions } from '../common/lookups.js';
import { LoadError } from '../common/QueryView.js';
import { numParam, useUrlParams } from '../common/url-state.js';

const HORIZONS = [
  { value: '30', label: 'Dans les 30 jours' },
  { value: '60', label: 'Dans les 60 jours' },
  { value: '90', label: 'Dans les 90 jours' },
];

/** Lots et péremptions : stock détaillé trié par date de péremption croissante. */
export function LotsPage(): ReactElement {
  usePageTitle('Lots et péremptions');
  const url = useUrlParams();
  const { options: locationOpts } = useLocationOptions();
  const categories = useCategories();
  const jours = numParam(url.get('jours'));
  const expired = url.get('perimes') === '1';
  const list = useApiQuery('listStock', {
    query: {
      locationId: numParam(url.get('emplacement')),
      categoryId: numParam(url.get('categorie')),
      expiresBefore: jours ? todayIso(jours) : undefined,
      includeExpired: expired,
      sort: 'expiry',
      page: url.page,
      pageSize: 25,
    },
  });

  return (
    <>
      <PageHeader
        title="Lots et péremptions"
        intro="Chaque lot en stock, du plus proche de la péremption au plus lointain."
      />
      <form
        role="search"
        aria-label="Filtrer les lots"
        className={common.filters}
        onSubmit={(e) => e.preventDefault()}
      >
        <Select
          label="Péremption"
          placeholder="Toutes les dates"
          value={jours ? String(jours) : ''}
          onChange={(e) => url.set({ jours: e.target.value })}
          options={HORIZONS}
        />
        <Select
          label="Emplacement"
          placeholder="Tous"
          value={url.get('emplacement')}
          onChange={(e) => url.set({ emplacement: e.target.value })}
          options={locationOpts}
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
        <Checkbox
          label="Inclure les lots périmés"
          checked={expired}
          onChange={(e) => url.set({ perimes: e.target.checked ? '1' : null })}
        />
      </form>
      {list.error && list.data === undefined ? (
        <LoadError error={list.error} onRetry={list.reload} />
      ) : (
        <>
          <DataTable
            caption="Lots en stock"
            isLoading={list.isLoading}
            rows={list.data?.items ?? []}
            getRowKey={(r) => `${r.lot.id}-${r.location.id}`}
            columns={[
              {
                key: 'product',
                header: 'Produit',
                isRowHeader: true,
                render: (r) => <Link to={`/produits/${r.product.id}`}>{r.product.name}</Link>,
              },
              { key: 'lot', header: 'Lot', render: (r) => r.lot.lotNumber || '—' },
              {
                key: 'expiry',
                header: 'Péremption',
                render: (r) =>
                  r.lot.expiryDate ? (
                    <span>
                      {formatDate(r.lot.expiryDate)}{' '}
                      {r.daysToExpiry !== null && r.daysToExpiry <= 90 && (
                        <StatusBadge
                          status={r.daysToExpiry < 0 ? 'expired' : 'expiring'}
                          label={expiryLabel(r.daysToExpiry)}
                        />
                      )}
                    </span>
                  ) : (
                    'Sans date'
                  ),
              },
              { key: 'location', header: 'Emplacement', render: (r) => r.location.name },
              {
                key: 'quantity',
                header: 'Quantité',
                align: 'end',
                render: (r) => `${formatNumber(r.quantity)} ${r.product.stockUnit}`,
              },
            ]}
            empty={
              <EmptyState
                icon="clock"
                title="Aucun lot à afficher"
                description="Aucun lot ne correspond à ces filtres."
              />
            }
          />
          {list.data && list.data.total > 0 && (
            <Pagination
              page={list.data.page}
              pageSize={list.data.pageSize}
              total={list.data.total}
              itemLabel="lots"
              onPageChange={url.setPage}
            />
          )}
        </>
      )}
    </>
  );
}
