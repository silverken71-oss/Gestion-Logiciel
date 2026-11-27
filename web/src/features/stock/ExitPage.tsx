import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { RouteResponse } from '@gestion-stock/shared';
import { EXIT_REASONS } from '@gestion-stock/shared/contracts/enums';
import { useApi } from '../../api/api-context.js';
import { useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { DataTable } from '../../design/components/DataTable.js';
import { NumberField } from '../../design/components/NumberField.js';
import { Select } from '../../design/components/Select.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { TextAreaField } from '../../design/components/TextAreaField.js';
import { useToast } from '../../design/components/Toast.js';
import { formatDate, plural } from '../../i18n/format.js';
import { useOffline, useWriteGuard } from '../../offline/OfflineProvider.js';
import common from '../common/common.module.css';
import { intParam, newOperationId, useDebounced } from '../common/helpers.js';
import { REASON_LABELS } from '../common/lookups.js';
import { ProductFinder } from '../common/ProductFinder.js';
import { ErrorNote } from '../common/QueryView.js';

type ProductDetail = RouteResponse<'getProduct'>;
type Preview = RouteResponse<'previewExit'>;

/** Sortie de stock : aperçu FEFO, motif, lot imposé avec dérogation explicite. */
export function ExitPage(): ReactElement {
  usePageTitle('Sortie de stock');
  const api = useApi();
  const toast = useToast();
  const guard = useWriteGuard();
  const { refresh } = useOffline();
  const [params] = useSearchParams();
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [locationId, setLocationId] = useState<number | null>(null);
  const [quantity, setQuantity] = useState<number | null>(1);
  const [reason, setReason] = useState<(typeof EXIT_REASONS)[number]>('SOIN');
  const [lotId, setLotId] = useState<number | null>(null);
  const [override, setOverride] = useState(false);
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showProblems, setShowProblems] = useState(false);
  const [done, setDone] = useState<RouteResponse<'createExit'> | null>(null);
  const operationId = useRef(newOperationId());
  const preloaded = useRef(false);

  const loadProduct = async (id: number): Promise<void> => {
    setLoadError(null);
    try {
      const p = await api.call('getProduct', { params: { id } });
      const first = p.stockLines.find((l) => l.quantity > 0);
      setProduct(p);
      setLocationId(first?.location.id ?? null);
      setLotId(null);
      setOverride(false);
      setPreview(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Produit introuvable.');
    }
  };
  const loadRef = useRef(loadProduct);
  loadRef.current = loadProduct;
  const wanted = intParam(params.get('produit'));
  useEffect(() => {
    if (preloaded.current || wanted === null) return;
    preloaded.current = true;
    void loadRef.current(wanted);
  }, [wanted]);

  const stockHere = useMemo(
    () => (product?.stockLines ?? []).filter((l) => l.quantity > 0),
    [product],
  );
  const locationOpts = useMemo(() => {
    const seen = new Map<number, string>();
    for (const l of stockHere)
      if (!seen.has(l.location.id)) seen.set(l.location.id, l.location.name);
    return [...seen].map(([value, label]) => ({ value: String(value), label }));
  }, [stockHere]);
  const lotsHere = stockHere.filter((l) => l.location.id === locationId);
  const availableHere = lotsHere.reduce((s, l) => s + l.quantity, 0);

  const wantedQty = useDebounced(quantity, 250);
  useEffect(() => {
    if (!product || locationId === null || !wantedQty || wantedQty < 1) {
      setPreview(null);
      return;
    }
    const controller = new AbortController();
    setPreviewError(null);
    api
      .call('previewExit', {
        body: { productId: product.id, locationId, quantity: wantedQty },
        signal: controller.signal,
      })
      .then(setPreview, (e: unknown) => {
        if (!controller.signal.aborted)
          setPreviewError(e instanceof Error ? e.message : 'Aperçu impossible.');
      });
    return () => controller.abort();
  }, [api, product, locationId, wantedQty]);

  const chosenLot = lotsHere.find((l) => l.lotId === lotId);
  const fefoFirst = preview?.allocation[0]?.lotId;
  const needsOverride = lotId !== null && fefoFirst !== undefined && lotId !== fefoFirst;
  const effectiveQty = quantity ?? 0;
  const maxQty = chosenLot ? chosenLot.quantity : availableHere;

  const problems: string[] = [];
  if (!product) problems.push('Choisissez un produit.');
  else if (locationId === null) problems.push('Ce produit n’a aucun stock disponible.');
  if (effectiveQty < 1) problems.push('Saisissez une quantité d’au moins 1.');
  else if (effectiveQty > maxQty) problems.push(`Stock insuffisant : ${maxQty} disponible(s).`);
  if (reason === 'AUTRE' && note.trim() === '') problems.push('Précisez le motif dans la note.');
  if (needsOverride && !override)
    problems.push('Confirmez la sortie d’un lot qui ne périme pas en premier.');

  const submit = useMutation(() =>
    api.call('createExit', {
      body: {
        operationId: operationId.current,
        productId: product!.id,
        locationId: locationId!,
        quantity: effectiveQty,
        reason,
        ...(lotId !== null ? { lotId } : {}),
        ...(needsOverride && override ? { confirmFefoOverride: true } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
    }),
  );
  const undo = useMutation(async (ids: number[]) => {
    for (const id of ids)
      await api.call('cancelMovement', { params: { id }, body: { note: 'Annulation immédiate' } });
  });

  const send = async (): Promise<void> => {
    setShowProblems(true);
    if (problems.length > 0) return;
    const result = await submit.run();
    if (!result) return;
    setDone(result);
    void refresh().catch(() => undefined);
    toast.show({
      title: 'Sortie enregistrée',
      message: `${plural(effectiveQty, product!.stockUnit)} — ${product!.name}`,
      action: {
        label: 'Annuler la sortie',
        onAction: () => {
          void undo.run(result.movements.map((m) => m.id)).then((ok) => {
            if (ok !== undefined) {
              toast.show({ title: 'Sortie annulée', message: 'Le stock a été rétabli.' });
              void refresh().catch(() => undefined);
              setDone(null);
              operationId.current = newOperationId();
              void loadProduct(product!.id);
            }
          });
        },
      },
    });
  };

  const reset = (): void => {
    setProduct(null);
    setDone(null);
    setQuantity(1);
    setNote('');
    setShowProblems(false);
    submit.reset();
    operationId.current = newOperationId();
  };

  if (done && product) {
    return (
      <>
        <PageHeader title="Sortie de stock" />
        <Banner tone="success" title="Sortie enregistrée" live="polite">
          <p>
            {plural(effectiveQty, product.stockUnit)} sorti(s) : {product.name}.
          </p>
        </Banner>
        <Card title="Lots utilisés">
          <ul className={common.plainList}>
            {done.movements.map((m) => (
              <li key={m.id}>
                <span>
                  Lot {m.lot.lotNumber || '—'}{' '}
                  {m.lot.expiryDate && `(péremption ${formatDate(m.lot.expiryDate)})`}
                </span>
                <strong>−{Math.abs(m.quantity)}</strong>
              </li>
            ))}
          </ul>
          <div className="cluster">
            <Button icon="plus" onClick={reset}>
              Autre sortie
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
        title="Sortie de stock"
        intro="Le logiciel propose d’abord le lot qui périme en premier (règle FEFO)."
      />
      {!product ? (
        <Card title="Quel produit sortez-vous ?">
          <ProductFinder onPick={(p) => void loadProduct(p.id)} />
          {loadError && (
            <Banner tone="danger" live="assertive" title="Produit non chargé">
              <p>{loadError}</p>
            </Banner>
          )}
        </Card>
      ) : (
        <>
          <Card
            title={product.name}
            extra={
              <Button variant="secondary" size="sm" onClick={() => setProduct(null)}>
                Changer de produit
              </Button>
            }
          >
            <p className="cluster">
              <StatusBadge
                status={product.totalQty === 0 ? 'out' : 'ok'}
                label={`${plural(product.totalQty, product.stockUnit)} en stock`}
              />
              {product.coldChain && <StatusBadge status="cold" />}
              {product.narcotic && <StatusBadge status="narcotic" />}
            </p>
            {stockHere.length === 0 ? (
              <Banner tone="warning" title="Aucun stock disponible">
                <p>Ce produit n’a aucune unité en stock : il n’y a rien à sortir.</p>
              </Banner>
            ) : (
              <div className={common.lineGrid}>
                <Select
                  label="Emplacement"
                  value={locationId === null ? '' : String(locationId)}
                  onChange={(e) => {
                    setLocationId(Number(e.target.value));
                    setLotId(null);
                    setOverride(false);
                  }}
                  options={locationOpts}
                />
                <NumberField
                  label="Quantité à sortir"
                  required
                  min={1}
                  max={maxQty}
                  value={quantity}
                  unit={product.stockUnit}
                  hint={`${maxQty} disponible(s) ici`}
                  onChange={setQuantity}
                />
                <Select
                  label="Motif de la sortie"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value as (typeof EXIT_REASONS)[number])}
                  options={EXIT_REASONS.map((r) => ({ value: r, label: REASON_LABELS[r] }))}
                />
              </div>
            )}
          </Card>

          {stockHere.length > 0 && (
            <>
              <Card title="Lots qui seront utilisés">
                {previewError && <p role="alert">{previewError}</p>}
                {preview ? (
                  <DataTable
                    caption="Aperçu de la sortie selon la règle FEFO"
                    captionHidden
                    rows={preview.allocation}
                    getRowKey={(r) => r.lotId}
                    columns={[
                      {
                        key: 'lotNumber',
                        header: 'Lot',
                        isRowHeader: true,
                        render: (r) => r.lotNumber || '—',
                      },
                      {
                        key: 'expiryDate',
                        header: 'Péremption',
                        render: (r) => formatDate(r.expiryDate) || 'Sans date',
                      },
                      {
                        key: 'quantity',
                        header: 'À sortir',
                        align: 'end',
                        render: (r) => plural(r.quantity, product.stockUnit),
                      },
                    ]}
                  />
                ) : (
                  <p className="text-muted">Saisissez une quantité pour voir les lots concernés.</p>
                )}
                <Select
                  label="Imposer un lot précis (facultatif)"
                  hint="À utiliser seulement si vous devez sortir un autre lot que celui proposé."
                  value={lotId === null ? '' : String(lotId)}
                  placeholder="Automatique (le plus proche de la péremption)"
                  onChange={(e) => {
                    setLotId(e.target.value ? Number(e.target.value) : null);
                    setOverride(false);
                  }}
                  options={lotsHere.map((l) => ({
                    value: String(l.lotId),
                    label: `Lot ${l.lotNumber || '—'} — ${l.expiryDate ? formatDate(l.expiryDate) : 'sans date'} — ${l.quantity} disponible(s)`,
                  }))}
                />
                {needsOverride && (
                  <Banner tone="warning" title="Ce lot ne périme pas en premier" live="polite">
                    <Checkbox
                      label="Je sors volontairement ce lot (dérogation FEFO)"
                      checked={override}
                      onChange={(e) => setOverride(e.target.checked)}
                    />
                  </Banner>
                )}
              </Card>
              <Card title="Précision">
                <TextAreaField
                  label="Note (facultatif)"
                  patientWarning
                  maxLength={140}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </Card>
              <ErrorNote error={submit.error} title="La sortie n’a pas été enregistrée" />
              {showProblems && problems.length > 0 && (
                <Banner tone="warning" title="À corriger avant de continuer" live="assertive">
                  <ul>
                    {problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </Banner>
              )}
              <div className={common.stickyBar}>
                <span>
                  {plural(effectiveQty, product.stockUnit)} · {REASON_LABELS[reason]}
                </span>
                <Button
                  icon="arrow-out"
                  isLoading={submit.isPending}
                  disabled={guard.disabled}
                  title={guard.reason}
                  onClick={() => void send()}
                >
                  {`Sortir ${plural(effectiveQty, product.stockUnit)}`}
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
