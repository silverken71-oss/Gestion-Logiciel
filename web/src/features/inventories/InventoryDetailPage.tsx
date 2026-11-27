import { useState, type ReactElement } from 'react';
import { useNavigate, useParams } from 'react-router';
import type { RouteBodyInput, RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { ConfirmDialog } from '../../design/components/ConfirmDialog.js';
import { DataTable } from '../../design/components/DataTable.js';
import { DateField } from '../../design/components/DateField.js';
import { Dialog } from '../../design/components/Dialog.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { Field } from '../../design/components/Field.js';
import { NumberField } from '../../design/components/NumberField.js';
import { Select } from '../../design/components/Select.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { useToast } from '../../design/components/Toast.js';
import { formatDate } from '../../i18n/format.js';
import { useOffline, useWriteGuard } from '../../offline/OfflineProvider.js';
import { ExportButtons } from '../common/ExportButtons.js';
import { locationOptions, useLocations } from '../common/lookups.js';
import { ProductFinder } from '../common/ProductFinder.js';
import { ErrorNote, QueryView } from '../common/QueryView.js';
import { INVENTORY_STATUS_LABELS } from './InventoriesPage.js';

type Line = RouteResponse<'getInventory'>['lines'][number];

/** Détail d'un inventaire : comptage ligne par ligne, écarts, validation ou annulation. */
export function InventoryDetailPage(): ReactElement {
  const { id } = useParams();
  const inventoryId = Number(id);
  const api = useApi();
  const toast = useToast();
  const guard = useWriteGuard();
  const { refresh } = useOffline();
  const navigate = useNavigate();
  const query = useApiQuery('getInventory', { params: { id: inventoryId } });
  const locations = useLocations();
  usePageTitle(`Inventaire n° ${id ?? ''}`);

  const [counting, setCounting] = useState<Line | null>(null);
  const [counted, setCounted] = useState<number | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addProduct, setAddProduct] = useState<{ id: number; name: string } | null>(null);
  const [addLot, setAddLot] = useState('');
  const [addExpiry, setAddExpiry] = useState<string | null>(null);
  const [addLocation, setAddLocation] = useState('');
  const [addQty, setAddQty] = useState<number | null>(1);
  const [validateOpen, setValidateOpen] = useState(false);
  const [zeroUncounted, setZeroUncounted] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  const putLine = useMutation((body: RouteBodyInput<'putInventoryLine'>) =>
    api.call('putInventoryLine', { params: { id: inventoryId }, body }),
  );
  const validate = useMutation(() =>
    api.call('validateInventory', {
      params: { id: inventoryId },
      body: { zeroUncounted, confirm: true },
    }),
  );
  const cancel = useMutation(async () => {
    await api.call('cancelInventory', { params: { id: inventoryId } });
    return true;
  });

  const save = async (line: Line, qty: number): Promise<void> => {
    const r = await putLine.run({
      lotId: line.lotId,
      locationId: line.locationId,
      countedQty: qty,
    });
    if (r) {
      setCounting(null);
      query.reload();
    }
  };

  return (
    <QueryView query={query}>
      {(inv) => {
        const open = inv.status === 'EN_COURS';
        const uncounted = inv.lines.filter((l) => l.countedQty === null).length;
        const gaps = inv.lines.filter((l) => l.difference !== null && l.difference !== 0).length;
        return (
          <>
            <PageHeader
              title={`Inventaire n° ${inv.id} — ${inv.location?.name ?? 'Tout le stock'}`}
              intro={
                <span className="cluster">
                  <StatusBadge
                    status={open ? 'warning' : inv.status === 'VALIDEE' ? 'ok' : 'neutral'}
                    label={INVENTORY_STATUS_LABELS[inv.status]}
                    size="lg"
                  />
                  <span>
                    {inv.lines.length - uncounted} ligne(s) comptée(s) sur {inv.lines.length} ·{' '}
                    {gaps} écart(s)
                  </span>
                </span>
              }
              actions={
                open && (
                  <Button
                    icon="check"
                    disabled={guard.disabled}
                    title={guard.reason}
                    onClick={() => setValidateOpen(true)}
                  >
                    Valider l’inventaire
                  </Button>
                )
              }
            />
            <ErrorNote error={putLine.error} title="Comptage non enregistré" />
            <DataTable
              caption="Lignes de l’inventaire"
              rows={inv.lines}
              getRowKey={(l) => `${l.lotId}-${l.locationId}`}
              columns={[
                { key: 'productName', header: 'Produit', isRowHeader: true },
                {
                  key: 'lotNumber',
                  header: 'Lot',
                  render: (l) =>
                    `${l.lotNumber || '—'}${l.expiryDate ? ` (${formatDate(l.expiryDate)})` : ''}`,
                },
                { key: 'locationName', header: 'Emplacement' },
                { key: 'theoreticalQty', header: 'Théorique', align: 'end' },
                {
                  key: 'countedQty',
                  header: 'Compté',
                  align: 'end',
                  render: (l) => (l.countedQty === null ? 'Non compté' : l.countedQty),
                },
                {
                  key: 'difference',
                  header: 'Écart',
                  align: 'end',
                  render: (l) =>
                    l.difference === null ? (
                      '—'
                    ) : l.difference === 0 ? (
                      <StatusBadge status="ok" label="Conforme" />
                    ) : (
                      <StatusBadge
                        status="warning"
                        label={`${l.difference > 0 ? '+' : ''}${l.difference}`}
                      />
                    ),
                },
              ]}
              rowActions={
                open
                  ? (l) => (
                      <span className="cluster">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setCounting(l);
                            setCounted(l.countedQty ?? l.theoreticalQty);
                            putLine.reset();
                          }}
                        >
                          Compter
                          <span className="visually-hidden"> {l.productName}</span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="check"
                          onClick={() => void save(l, l.theoreticalQty)}
                        >
                          Conforme
                          <span className="visually-hidden"> : {l.productName}</span>
                        </Button>
                      </span>
                    )
                  : undefined
              }
              empty={
                <EmptyState
                  icon="clipboard"
                  title="Aucune ligne"
                  description="Il n’y a rien à compter ici."
                />
              }
            />
            {open ? (
              <Card title="Autres actions">
                <div className="cluster">
                  <Button variant="secondary" icon="plus" onClick={() => setAddOpen(true)}>
                    Ajouter un lot non listé
                  </Button>
                  <Button variant="danger" onClick={() => setCancelOpen(true)}>
                    Annuler l’inventaire
                  </Button>
                </div>
              </Card>
            ) : (
              <Card title="Télécharger le compte rendu">
                <ExportButtons
                  report={`inventory-${inv.id}`}
                  subject="le compte rendu d’inventaire"
                />
              </Card>
            )}

            <Dialog
              open={counting !== null}
              onClose={() => setCounting(null)}
              title={counting ? `Compter : ${counting.productName}` : ''}
              description={
                counting &&
                `Lot ${counting.lotNumber || '—'} · ${counting.locationName} · théorique : ${counting.theoreticalQty}`
              }
              footer={
                <>
                  <Button variant="secondary" onClick={() => setCounting(null)}>
                    Annuler
                  </Button>
                  <Button
                    isLoading={putLine.isPending}
                    disabled={counted === null}
                    onClick={() => counting && counted !== null && void save(counting, counted)}
                  >
                    Enregistrer le comptage
                  </Button>
                </>
              }
            >
              <ErrorNote error={putLine.error} />
              <NumberField
                label="Quantité comptée"
                min={0}
                max={1_000_000}
                value={counted}
                onChange={setCounted}
                autoFocus
              />
            </Dialog>

            <Dialog
              open={addOpen}
              onClose={() => setAddOpen(false)}
              title="Ajouter un lot non listé"
              footer={
                <>
                  <Button variant="secondary" onClick={() => setAddOpen(false)}>
                    Annuler
                  </Button>
                  <Button
                    isLoading={putLine.isPending}
                    disabled={!addProduct || !addLocation || addQty === null}
                    onClick={() =>
                      void putLine
                        .run({
                          productId: addProduct!.id,
                          lotNumber: addLot.trim(),
                          expiryDate: addExpiry,
                          locationId: Number(addLocation),
                          countedQty: addQty!,
                        })
                        .then((r) => {
                          if (r) {
                            setAddOpen(false);
                            setAddProduct(null);
                            setAddLot('');
                            setAddExpiry(null);
                            query.reload();
                          }
                        })
                    }
                  >
                    Ajouter au comptage
                  </Button>
                </>
              }
            >
              <ErrorNote error={putLine.error} />
              {addProduct ? (
                <p>
                  <strong>{addProduct.name}</strong>{' '}
                  <Button variant="ghost" size="sm" onClick={() => setAddProduct(null)}>
                    Changer
                  </Button>
                </p>
              ) : (
                <ProductFinder scan={false} onPick={setAddProduct} />
              )}
              <Field
                label="Numéro de lot"
                maxLength={20}
                value={addLot}
                onChange={(e) => setAddLot(e.target.value)}
              />
              <DateField label="Date de péremption" value={addExpiry} onChange={setAddExpiry} />
              <Select
                label="Emplacement"
                required
                placeholder="Choisir…"
                value={addLocation}
                onChange={(e) => setAddLocation(e.target.value)}
                options={locationOptions(locations.data)}
              />
              <NumberField label="Quantité comptée" min={0} value={addQty} onChange={setAddQty} />
            </Dialog>

            <Dialog
              open={validateOpen}
              onClose={() => setValidateOpen(false)}
              title="Valider l’inventaire ?"
              description="Le stock sera corrigé selon les écarts constatés. Cette action ne peut pas être annulée."
              tone="danger"
              footer={
                <>
                  <Button variant="secondary" onClick={() => setValidateOpen(false)}>
                    Continuer le comptage
                  </Button>
                  <Button
                    isLoading={validate.isPending}
                    onClick={() =>
                      void validate.run().then((r) => {
                        if (r) {
                          setValidateOpen(false);
                          void refresh().catch(() => undefined);
                          toast.show({
                            title: 'Inventaire validé',
                            message: `${r.movementsCreated} correction(s) de stock.`,
                          });
                          query.reload();
                        }
                      })
                    }
                  >
                    Valider et corriger le stock
                  </Button>
                </>
              }
            >
              <ErrorNote error={validate.error} />
              {uncounted > 0 && (
                <Banner tone="warning" title={`${uncounted} ligne(s) non comptée(s)`}>
                  <Checkbox
                    label="Mettre à zéro les lignes non comptées"
                    hint="Sinon, leur stock reste inchangé."
                    checked={zeroUncounted}
                    onChange={(e) => setZeroUncounted(e.target.checked)}
                  />
                </Banner>
              )}
            </Dialog>

            <ConfirmDialog
              open={cancelOpen}
              title="Annuler cet inventaire ?"
              message="Les comptages saisis seront abandonnés. Le stock ne sera pas modifié."
              confirmLabel="Annuler l’inventaire"
              tone="danger"
              error={cancel.error?.message}
              onCancel={() => setCancelOpen(false)}
              onConfirm={async () => {
                if (await cancel.run()) {
                  setCancelOpen(false);
                  void navigate('/inventaires');
                }
              }}
            />
          </>
        );
      }}
    </QueryView>
  );
}
