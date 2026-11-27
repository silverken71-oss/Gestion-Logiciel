import { useState, type ReactElement } from 'react';
import { useParams } from 'react-router';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { ConfirmDialog } from '../../design/components/ConfirmDialog.js';
import { DataTable } from '../../design/components/DataTable.js';
import { Dialog } from '../../design/components/Dialog.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { Field } from '../../design/components/Field.js';
import { LinkButton } from '../../design/components/LinkButton.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { productStateStatus } from '../../design/components/status.js';
import { useToast } from '../../design/components/Toast.js';
import { formatDate, formatDateTime, formatNumber } from '../../i18n/format.js';
import { useCurrentUser } from '../../session/session-context.js';
import { useOffline } from '../../offline/OfflineProvider.js';
import { OfflineProductSheet } from '../common/offline-views.js';
import common from '../common/common.module.css';
import { LOCATION_TYPE_LABELS } from '../common/lookups.js';
import { ErrorNote, QueryView } from '../common/QueryView.js';
import styles from './products.module.css';

type Detail = RouteResponse<'getProduct'>;

function Facts({ p }: { p: Detail }): ReactElement {
  return (
    <dl className={styles.facts}>
      <dt>Catégorie</dt>
      <dd>{p.category.name}</dd>
      <dt>Unité de stock</dt>
      <dd>{p.stockUnit}</dd>
      <dt>Conditionnement</dt>
      <dd>{p.packSize > 1 ? `${p.packSize} ${p.stockUnit} par boîte` : 'Vendu à l’unité'}</dd>
      <dt>Seuil d’alerte</dt>
      <dd>{formatNumber(p.lowThreshold)}</dd>
      <dt>Quantité cible</dt>
      <dd>{formatNumber(p.targetQty)}</dd>
      <dt>Fournisseur</dt>
      <dd>{p.supplier ?? '—'}</dd>
      <dt>Suivi par lot</dt>
      <dd>{p.tracksLot ? 'Oui' : 'Non'}</dd>
      <dt>Péremption obligatoire</dt>
      <dd>{p.expiryRequired ? 'Oui' : 'Non'}</dd>
      <dt>Échantillon</dt>
      <dd>{p.sample ? 'Oui' : 'Non'}</dd>
      <dt>Note</dt>
      <dd>{p.notes ?? '—'}</dd>
      <dt>Dernière modification</dt>
      <dd>{formatDateTime(p.updatedAt)}</dd>
    </dl>
  );
}

/** Fiche produit : stock par lot et emplacement, codes-barres, actions. */
export function ProductDetailPage(): ReactElement {
  const { id } = useParams();
  const productId = Number(id);
  const api = useApi();
  const toast = useToast();
  const off = useOffline();
  const me = useCurrentUser();
  const isAdmin = me.user.role === 'admin';
  const query = useApiQuery(
    'getProduct',
    { params: { id: productId } },
    { enabled: off.mode !== 'offline' },
  );
  usePageTitle(query.data?.name ?? 'Produit');
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const [barcode, setBarcode] = useState('');
  const [removeId, setRemoveId] = useState<number | null>(null);

  const archive = useMutation(async (archived: boolean) => {
    await api.call(archived ? 'unarchiveProduct' : 'archiveProduct', { params: { id: productId } });
    return true;
  });
  const addBarcode = useMutation(() =>
    api.call('addBarcode', { params: { id: productId }, body: { value: barcode.trim() } }),
  );
  const removeBarcode = useMutation(async (barcodeId: number) => {
    await api.call('removeBarcode', { params: { id: productId, barcodeId } });
    return true;
  });

  if (off.mode === 'offline' && off.lookup) {
    return <OfflineProductSheet lookup={off.lookup} productId={productId} />;
  }

  if (!Number.isInteger(productId) || productId < 1) {
    return (
      <EmptyState
        title="Produit introuvable"
        action={<LinkButton to="/produits">Retour aux produits</LinkButton>}
      />
    );
  }

  return (
    <QueryView query={query}>
      {(p) => (
        <>
          <PageHeader
            title={p.name}
            intro={
              <span className="cluster">
                <StatusBadge status={productStateStatus(p.state)} size="lg" />
                {p.isArchived && <StatusBadge status="neutral" label="Archivé" size="lg" />}
                {p.coldChain && <StatusBadge status="cold" size="lg" />}
                {p.narcotic && <StatusBadge status="narcotic" size="lg" />}
              </span>
            }
            actions={
              <>
                {!p.isArchived && (
                  <>
                    <LinkButton to={`/entree?produit=${p.id}`} icon="arrow-in">
                      Entrée
                    </LinkButton>
                    <LinkButton to={`/sortie?produit=${p.id}`} icon="arrow-out" variant="secondary">
                      Sortie
                    </LinkButton>
                  </>
                )}
                <LinkButton to={`/produits/${p.id}/modifier`} icon="settings" variant="secondary">
                  Modifier
                </LinkButton>
              </>
            }
          />
          {p.isArchived && (
            <Banner tone="info" title="Produit archivé">
              <p>Il n’apparaît plus dans les listes courantes et ne peut plus recevoir d’entrée.</p>
            </Banner>
          )}
          <p className={styles.total}>
            Stock total : <strong>{formatNumber(p.totalQty)}</strong> {p.stockUnit}
          </p>

          <Card title="Stock par lot et emplacement">
            <DataTable
              caption="Stock par lot et emplacement"
              captionHidden
              rows={p.stockLines}
              getRowKey={(r) => `${r.lotId}-${r.location.id}`}
              columns={[
                { key: 'lot', header: 'Lot', isRowHeader: true, render: (r) => r.lotNumber || '—' },
                {
                  key: 'expiryDate',
                  header: 'Péremption',
                  render: (r) => formatDate(r.expiryDate) || 'Sans date',
                },
                {
                  key: 'location',
                  header: 'Emplacement',
                  render: (r) => `${r.location.name} (${LOCATION_TYPE_LABELS[r.location.type]})`,
                },
                {
                  key: 'quantity',
                  header: 'Quantité',
                  align: 'end',
                  render: (r) => `${formatNumber(r.quantity)} ${p.stockUnit}`,
                },
              ]}
              empty={
                <EmptyState
                  headingLevel={3}
                  title="Aucun stock"
                  description="Ce produit n’a aucune unité en stock pour le moment."
                />
              }
            />
            <LinkButton to={`/mouvements?produit=${p.id}`} icon="history" variant="secondary">
              Voir l’historique des mouvements
            </LinkButton>
          </Card>

          <Card title="Caractéristiques">
            <Facts p={p} />
          </Card>

          <Card
            title="Codes-barres"
            extra={
              <Button
                variant="secondary"
                size="sm"
                icon="plus"
                onClick={() => setBarcodeOpen(true)}
              >
                Ajouter un code
              </Button>
            }
          >
            {p.barcodes.length === 0 ? (
              <p className="text-muted">Aucun code-barres : ce produit ne peut pas être scanné.</p>
            ) : (
              <ul className={common.plainList}>
                {p.barcodes.map((b) => (
                  <li key={b.id}>
                    <span>
                      <span className="mono">{b.value}</span>{' '}
                      <span className="text-muted">({b.type})</span>
                    </span>
                    {isAdmin && (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon="close"
                        onClick={() => setRemoveId(b.id)}
                        aria-label={`Supprimer le code ${b.value}`}
                      >
                        Supprimer
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {isAdmin && (
            <Card title="Administration">
              <Button
                variant={p.isArchived ? 'secondary' : 'danger'}
                onClick={() => setArchiveOpen(true)}
              >
                {p.isArchived ? 'Désarchiver ce produit' : 'Archiver ce produit'}
              </Button>
            </Card>
          )}

          <ConfirmDialog
            open={archiveOpen}
            title={p.isArchived ? 'Désarchiver ce produit ?' : 'Archiver ce produit ?'}
            message={
              p.isArchived
                ? 'Le produit réapparaîtra dans les listes et pourra recevoir du stock.'
                : 'Le produit sera masqué des listes courantes. Son historique est conservé.'
            }
            confirmLabel={p.isArchived ? 'Désarchiver' : 'Archiver'}
            tone={p.isArchived ? 'default' : 'danger'}
            error={archive.error?.message}
            onCancel={() => {
              setArchiveOpen(false);
              archive.reset();
            }}
            onConfirm={async () => {
              if (await archive.run(p.isArchived)) {
                setArchiveOpen(false);
                void off.refresh().catch(() => undefined);
                toast.show({ title: p.isArchived ? 'Produit désarchivé' : 'Produit archivé' });
                query.reload();
              }
            }}
          />
          <ConfirmDialog
            open={removeId !== null}
            title="Supprimer ce code-barres ?"
            message="Ce code ne permettra plus de retrouver le produit au scan."
            confirmLabel="Supprimer le code"
            tone="danger"
            error={removeBarcode.error?.message}
            onCancel={() => setRemoveId(null)}
            onConfirm={async () => {
              if (await removeBarcode.run(removeId!)) {
                setRemoveId(null);
                query.reload();
              }
            }}
          />
          <Dialog
            open={barcodeOpen}
            onClose={() => setBarcodeOpen(false)}
            title="Ajouter un code-barres"
            footer={
              <>
                <Button variant="secondary" onClick={() => setBarcodeOpen(false)}>
                  Annuler
                </Button>
                <Button
                  isLoading={addBarcode.isPending}
                  disabled={barcode.trim() === ''}
                  onClick={() =>
                    void addBarcode.run().then((r) => {
                      if (r) {
                        setBarcodeOpen(false);
                        setBarcode('');
                        toast.show({ title: 'Code-barres ajouté' });
                        void off.refresh().catch(() => undefined);
                        query.reload();
                      }
                    })
                  }
                >
                  Ajouter ce code
                </Button>
              </>
            }
          >
            <ErrorNote error={addBarcode.error} />
            <Field
              label="Code-barres"
              hint="Tapez ou scannez le code."
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              autoComplete="off"
              data-autofocus=""
            />
          </Dialog>
        </>
      )}
    </QueryView>
  );
}
