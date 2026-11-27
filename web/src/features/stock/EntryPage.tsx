import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { RouteBodyInput, RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import { useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { DateField } from '../../design/components/DateField.js';
import { Field } from '../../design/components/Field.js';
import { NumberField } from '../../design/components/NumberField.js';
import { Select } from '../../design/components/Select.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { useToast } from '../../design/components/Toast.js';
import { formatNumber, plural } from '../../i18n/format.js';
import { useOffline, useWriteGuard } from '../../offline/OfflineProvider.js';
import common from '../common/common.module.css';
import { intParam, newOperationId } from '../common/helpers.js';
import { locationOptions, useLocations, type LocationItem } from '../common/lookups.js';
import { ProductFinder, type PickedProduct, type PickedScan } from '../common/ProductFinder.js';
import { ErrorNote, LoadError } from '../common/QueryView.js';

type ProductDetail = RouteResponse<'getProduct'>;

interface EntryLine {
  key: number;
  product: ProductDetail;
  locationId: number | null;
  lotNumber: string;
  expiryDate: string | null;
  quantity: number | null;
  unit: 'stock' | 'pack';
  note: string;
  confirmCold: boolean;
}

interface LineProblems {
  location?: string;
  lot?: string;
  expiry?: string;
  quantity?: string;
  cold?: string;
}

/** Contrôles de saisie d'une ligne (le serveur revérifie tout). */
export function entryLineProblems(
  line: Pick<
    EntryLine,
    'product' | 'locationId' | 'lotNumber' | 'expiryDate' | 'quantity' | 'confirmCold'
  >,
  location: Pick<LocationItem, 'type'> | undefined,
): LineProblems {
  const p: LineProblems = {};
  if (line.locationId === null) p.location = 'Choisissez l’emplacement de rangement.';
  if (line.product.tracksLot && line.lotNumber.trim() === '')
    p.lot = 'Le numéro de lot est obligatoire pour ce produit.';
  if (line.product.expiryRequired && line.expiryDate === null)
    p.expiry = 'La date de péremption est obligatoire pour ce produit.';
  if (line.quantity === null || line.quantity < 1)
    p.quantity = 'Saisissez une quantité d’au moins 1.';
  if (line.product.coldChain && location && location.type !== 'frigo' && !line.confirmCold)
    p.cold = 'Cochez la case pour confirmer le rangement hors du réfrigérateur.';
  return p;
}

/** Entrée de stock : réception multi-lignes (scan ou recherche), en une seule opération. */
export function EntryPage(): ReactElement {
  usePageTitle('Entrée de stock');
  const api = useApi();
  const toast = useToast();
  const guard = useWriteGuard();
  const { refresh } = useOffline();
  const [params] = useSearchParams();
  const locations = useLocations();
  const [lines, setLines] = useState<EntryLine[]>([]);
  const [defaultLocation, setDefaultLocation] = useState<number | null>(null);
  const [showProblems, setShowProblems] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [done, setDone] = useState<RouteResponse<'createEntries'> | null>(null);
  const operationId = useRef(newOperationId());
  const nextKey = useRef(1);
  const preloaded = useRef(false);

  const locs = locations.data ?? [];
  const effectiveDefault =
    defaultLocation ?? locs.find((l) => l.type === 'reserve')?.id ?? locs[0]?.id ?? null;

  const submit = useMutation((body: RouteBodyInput<'createEntries'>) =>
    api.call('createEntries', { body }),
  );

  const addProduct = async (picked: PickedProduct, scan?: PickedScan): Promise<void> => {
    setLoadError(null);
    try {
      const product = await api.call('getProduct', { params: { id: picked.id } });
      if (product.isArchived) {
        setLoadError(
          `« ${product.name} » est archivé : demandez à un administrateur de le réactiver.`,
        );
        return;
      }
      setLines((prev) => [
        ...prev,
        {
          key: nextKey.current++,
          product,
          locationId: effectiveDefault,
          lotNumber: scan?.lotNumber ?? '',
          expiryDate: scan?.expiryDate ?? null,
          quantity: 1,
          unit: 'stock',
          note: '',
          confirmCold: false,
        },
      ]);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Produit introuvable.');
    }
  };

  const addProductRef = useRef(addProduct);
  addProductRef.current = addProduct;
  const wantedId = intParam(params.get('produit'));
  const ready = locations.data !== undefined;
  useEffect(() => {
    if (preloaded.current || wantedId === null || !ready) return;
    preloaded.current = true;
    void addProductRef.current({ id: wantedId, name: '' });
  }, [wantedId, ready]);

  const update = (key: number, patch: Partial<EntryLine>): void =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const locationOf = (id: number | null): LocationItem | undefined => locs.find((l) => l.id === id);
  const problems = lines.map((l) => entryLineProblems(l, locationOf(l.locationId)));
  const invalid = problems.some((p) => Object.keys(p).length > 0);

  const send = async (): Promise<void> => {
    setShowProblems(true);
    if (lines.length === 0 || invalid) return;
    const result = await submit.run({
      operationId: operationId.current,
      lines: lines.map((l) => ({
        productId: l.product.id,
        locationId: l.locationId as number,
        ...(l.lotNumber.trim() ? { lotNumber: l.lotNumber.trim() } : {}),
        ...(l.expiryDate ? { expiryDate: l.expiryDate } : {}),
        quantity: l.quantity as number,
        unit: l.unit,
        ...(l.note.trim() ? { note: l.note.trim() } : {}),
        ...(l.product.coldChain && l.confirmCold ? { confirmColdChain: true } : {}),
      })),
    });
    if (result) {
      setDone(result);
      void refresh().catch(() => undefined);
      toast.show({
        title: 'Entrée enregistrée',
        message: plural(result.movements.length, 'ligne'),
      });
    }
  };

  const reset = (): void => {
    setLines([]);
    setDone(null);
    setShowProblems(false);
    submit.reset();
    operationId.current = newOperationId();
  };

  if (locations.error && !locations.data)
    return <LoadError error={locations.error} onRetry={locations.reload} />;

  if (done) {
    return (
      <>
        <PageHeader title="Entrée de stock" />
        <Banner tone="success" title="Entrée enregistrée" live="polite">
          <p>
            {plural(done.movements.length, 'ligne enregistrée', 'lignes enregistrées')} dans le
            stock.
          </p>
        </Banner>
        <Card title="Résumé">
          <ul className={common.plainList}>
            {done.movements.map((m) => (
              <li key={m.id}>
                <span>
                  {m.product.name} — lot {m.lot.lotNumber || '—'}
                </span>
                <strong>+{formatNumber(m.quantity)}</strong>
              </li>
            ))}
          </ul>
          <div className="cluster">
            <Button icon="plus" onClick={reset}>
              Saisir une autre réception
            </Button>
            <Link to="/">Retour à l’accueil</Link>
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Entrée de stock"
        intro="Scannez ou cherchez chaque produit reçu, vérifiez le lot et la date, puis enregistrez."
      />
      <Card title="Ajouter un produit reçu">
        <ProductFinder onPick={(p, s) => void addProduct(p, s)} />
        {loadError && (
          <Banner tone="danger" live="assertive" title="Produit non ajouté">
            <p>{loadError}</p>
          </Banner>
        )}
        <Select
          label="Emplacement de rangement par défaut"
          hint="Appliqué aux produits ajoutés ensuite ; modifiable ligne par ligne."
          value={effectiveDefault === null ? '' : String(effectiveDefault)}
          onChange={(e) => setDefaultLocation(Number(e.target.value))}
          options={locationOptions(locs)}
        />
      </Card>

      <h2>Produits reçus ({lines.length})</h2>
      {lines.length === 0 && (
        <p className="text-muted">
          Aucun produit pour l’instant. Scannez un code ou cherchez un nom ci-dessus.
        </p>
      )}
      {lines.map((l, i) => {
        const pr = showProblems ? problems[i]! : {};
        const loc = locationOf(l.locationId);
        const packed = l.unit === 'pack' && l.quantity ? l.quantity * l.product.packSize : null;
        return (
          <section
            key={l.key}
            className={common.lineCard}
            aria-label={`Ligne ${i + 1} : ${l.product.name}`}
          >
            <div className={common.lineHead}>
              <h3 className={common.lineTitle}>{l.product.name}</h3>
              <span className="cluster">
                {l.product.coldChain && <StatusBadge status="cold" />}
                {l.product.narcotic && <StatusBadge status="narcotic" />}
                <Button
                  variant="ghost"
                  size="sm"
                  icon="close"
                  onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}
                  aria-label={`Retirer ${l.product.name}`}
                >
                  Retirer
                </Button>
              </span>
            </div>
            <div className={common.lineGrid}>
              <Select
                label="Emplacement"
                required
                value={l.locationId === null ? '' : String(l.locationId)}
                placeholder="Choisir…"
                error={pr.location}
                onChange={(e) =>
                  update(l.key, {
                    locationId: e.target.value ? Number(e.target.value) : null,
                    confirmCold: false,
                  })
                }
                options={locationOptions(locs)}
              />
              <Field
                label="Numéro de lot"
                required={l.product.tracksLot}
                value={l.lotNumber}
                maxLength={20}
                error={pr.lot}
                onChange={(e) => update(l.key, { lotNumber: e.target.value })}
              />
              <DateField
                label="Date de péremption"
                required={l.product.expiryRequired}
                value={l.expiryDate}
                error={pr.expiry}
                onChange={(v) => update(l.key, { expiryDate: v })}
              />
              <NumberField
                label="Quantité reçue"
                required
                min={1}
                max={1_000_000}
                value={l.quantity}
                error={pr.quantity}
                unit={l.unit === 'pack' ? 'conditionnements' : l.product.stockUnit}
                onChange={(v) => update(l.key, { quantity: v })}
              />
              {l.product.packSize > 1 && (
                <Select
                  label="Unité de saisie"
                  hint={packed ? `= ${plural(packed, l.product.stockUnit)}` : undefined}
                  value={l.unit}
                  onChange={(e) => update(l.key, { unit: e.target.value as 'stock' | 'pack' })}
                  options={[
                    { value: 'stock', label: `En ${l.product.stockUnit}` },
                    { value: 'pack', label: `En conditionnements de ${l.product.packSize}` },
                  ]}
                />
              )}
              <Field
                label="Note (facultatif)"
                hint="Aucune information patient."
                maxLength={140}
                value={l.note}
                onChange={(e) => update(l.key, { note: e.target.value })}
              />
            </div>
            {l.product.coldChain && loc && loc.type !== 'frigo' && (
              <Banner tone="warning" title="Produit à conserver au froid" live="polite">
                <p>Cet emplacement n’est pas un réfrigérateur.</p>
                <Checkbox
                  label="Je confirme le rangement hors du réfrigérateur"
                  checked={l.confirmCold}
                  onChange={(e) => update(l.key, { confirmCold: e.target.checked })}
                />
                {pr.cold && <p role="alert">{pr.cold}</p>}
              </Banner>
            )}
          </section>
        );
      })}

      <ErrorNote error={submit.error} title="L’entrée n’a pas été enregistrée" />
      {showProblems && invalid && (
        <Banner tone="warning" live="assertive" title="Informations à compléter">
          <p>Corrigez les champs signalés avant d’enregistrer.</p>
        </Banner>
      )}
      <div className={common.stickyBar}>
        <span>{plural(lines.length, 'produit')} à enregistrer</span>
        <Button
          icon="check"
          isLoading={submit.isPending}
          disabled={lines.length === 0 || guard.disabled}
          title={guard.reason}
          onClick={() => void send()}
        >
          {`Enregistrer l’entrée (${plural(lines.length, 'ligne')})`}
        </Button>
      </div>
    </>
  );
}
