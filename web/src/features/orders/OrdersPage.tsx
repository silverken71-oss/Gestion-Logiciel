import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { useApiQuery } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { DataTable } from '../../design/components/DataTable.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { formatNumber, plural } from '../../i18n/format.js';
import { ExportButtons } from '../common/ExportButtons.js';
import { QueryView } from '../common/QueryView.js';

const REASONS = {
  RUPTURE: { status: 'out', label: 'Rupture' },
  STOCK_BAS: { status: 'low', label: 'Stock bas' },
  TROUSSE_INCOMPLETE: { status: 'warning', label: 'Trousse incomplète' },
} as const;

/** À commander : quantités suggérées, regroupées par fournisseur. */
export function OrdersPage(): ReactElement {
  usePageTitle('À commander');
  const query = useApiQuery('orderSuggestions');
  return (
    <>
      <PageHeader
        title="À commander"
        intro="Produits sous leur seuil, avec la quantité à commander arrondie aux boîtes entières."
        actions={
          <Button variant="secondary" icon="print" onClick={() => window.print()}>
            Imprimer la liste
          </Button>
        }
      />
      <QueryView query={query}>
        {(data) =>
          data.groups.length === 0 ? (
            <EmptyState
              icon="check-circle"
              title="Rien à commander"
              description="Tous les produits sont au-dessus de leur seuil d’alerte."
            />
          ) : (
            <>
              {data.groups.map((g) => (
                <Card key={g.supplier ?? 'aucun'} title={g.supplier ?? 'Fournisseur non renseigné'}>
                  <DataTable
                    caption={`Produits à commander chez ${g.supplier ?? 'un fournisseur non renseigné'}`}
                    captionHidden
                    rows={g.lines}
                    getRowKey={(l) => l.productId}
                    columns={[
                      {
                        key: 'productName',
                        header: 'Produit',
                        isRowHeader: true,
                        render: (l) => <Link to={`/produits/${l.productId}`}>{l.productName}</Link>,
                      },
                      {
                        key: 'totalQty',
                        header: 'En stock',
                        align: 'end',
                        render: (l) => `${formatNumber(l.totalQty)} ${l.stockUnit}`,
                      },
                      {
                        key: 'lowThreshold',
                        header: 'Seuil',
                        align: 'end',
                        render: (l) => formatNumber(l.lowThreshold),
                      },
                      {
                        key: 'suggestedQty',
                        header: 'À commander',
                        align: 'end',
                        render: (l) => (
                          <strong>
                            {plural(l.suggestedQty, l.stockUnit)}
                            {l.packSize > 1 && ` (boîtes de ${l.packSize})`}
                          </strong>
                        ),
                      },
                      {
                        key: 'reasons',
                        header: 'Motif',
                        render: (l) => (
                          <span className="cluster">
                            {l.reasons.map((r) => (
                              <StatusBadge
                                key={r}
                                status={REASONS[r].status}
                                label={REASONS[r].label}
                              />
                            ))}
                          </span>
                        ),
                      },
                    ]}
                  />
                </Card>
              ))}
              <Card title="Télécharger la liste">
                <ExportButtons report="orders" subject="la liste à commander" />
              </Card>
            </>
          )
        }
      </QueryView>
    </>
  );
}
