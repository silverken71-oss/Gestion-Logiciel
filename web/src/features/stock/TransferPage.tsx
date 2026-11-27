import { useMemo, useRef, useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import { useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { Field } from '../../design/components/Field.js';
import { NumberField } from '../../design/components/NumberField.js';
import { Select } from '../../design/components/Select.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { useToast } from '../../design/components/Toast.js';
import { formatDate, plural } from '../../i18n/format.js';
import { useOffline, useWriteGuard } from '../../offline/OfflineProvider.js';
import common from '../common/common.module.css';
import { newOperationId } from '../common/helpers.js';
import { locationOptions, useLocations } from '../common/lookups.js';
import { ProductFinder } from '../common/ProductFinder.js';
import { ErrorNote, LoadError } from '../common/QueryView.js';

type ProductDetail = RouteResponse<'getProduct'>;

/** Transfert d'un lot entre deux emplacements (réserve → salle de soin, trousse…). */
export function TransferPage(): ReactElement {
  usePageTitle('Transfert');
  const api = useApi();
  const toast = useToast();
  const guard = useWriteGuard();
  const { refresh } = useOffline();
  const locations = useLocations();
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [lineKey, setLineKey] = useState('');
  const [toId, setToId] = useState<number | null>(null);
  const [quantity, setQuantity] = useState<number | null>(1);
  const [note, setNote] = useState('');
  const [confirmCold, setConfirmCold] = useState(false);
  const [showProblems, setShowProblems] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const operationId = useRef(newOperationId());

  const sources = useMemo(
    () => (product?.stockLines ?? []).filter((l) => l.quantity > 0),
    [product],
  );
  const source = sources.find((l) => `${l.lotId}-${l.location.id}` === (lineKey || ''));
  const locs = locations.data ?? [];
  const dest = locs.find((l) => l.id === toId);

  const load = async (id: number): Promise<void> => {
    setLoadError(null);
    try {
      const p = await api.call('getProduct', { params: { id } });
      setProduct(p);
      const first = p.stockLines.find((l) => l.quantity > 0);
      setLineKey(first ? `${first.lotId}-${first.location.id}` : '');
      setQuantity(1);
      setToId(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Produit introuvable.');
    }
  };

  const problems: string[] = [];
  if (!source) problems.push('Choisissez le lot à déplacer.');
  if (toId === null) problems.push('Choisissez l’emplacement de destination.');
  else if (source && toId === source.location.id)
    problems.push('La destination doit être différente de la source.');
  if (!quantity || quantity < 1) problems.push('Saisissez une quantité d’au moins 1.');
  else if (source && quantity > source.quantity)
    problems.push(`Stock insuffisant : ${source.quantity} disponible(s).`);
  const coldNeeded = !!product?.coldChain && !!dest && dest.type !== 'frigo';
  if (coldNeeded && !confirmCold) problems.push('Confirmez le transfert hors du réfrigérateur.');

  const submit = useMutation(() =>
    api.call('createTransfer', {
      body: {
        operationId: operationId.current,
        lotId: source!.lotId,
        fromLocationId: source!.location.id,
        toLocationId: toId!,
        quantity: quantity!,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(coldNeeded && confirmCold ? { confirmColdChain: true } : {}),
      },
    }),
  );

  const send = async (): Promise<void> => {
    setShowProblems(true);
    if (problems.length > 0) return;
    const r = await submit.run();
    if (r) {
      setDone(true);
      void refresh().catch(() => undefined);
      toast.show({
        title: 'Transfert enregistré',
        message: `${plural(quantity!, product!.stockUnit)} déplacé(s).`,
      });
    }
  };

  const reset = (): void => {
    setProduct(null);
    setDone(false);
    setNote('');
    setConfirmCold(false);
    setShowProblems(false);
    submit.reset();
    operationId.current = newOperationId();
  };

  if (locations.error && !locations.data)
    return <LoadError error={locations.error} onRetry={locations.reload} />;

  if (done && product) {
    return (
      <>
        <PageHeader title="Transfert" />
        <Banner tone="success" title="Transfert enregistré" live="polite">
          <p>
            {plural(quantity!, product.stockUnit)} de {product.name} déplacé(s) vers {dest?.name}.
          </p>
        </Banner>
        <div className="cluster">
          <Button icon="plus" onClick={reset}>
            Autre transfert
          </Button>
          <Link to="/">Retour à l’accueil</Link>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Transfert"
        intro="Déplacez du stock d’un emplacement à un autre, lot par lot."
      />
      {!product ? (
        <Card title="Quel produit déplacez-vous ?">
          <ProductFinder onPick={(p) => void load(p.id)} />
          {loadError && (
            <Banner tone="danger" live="assertive" title="Produit non chargé">
              <p>{loadError}</p>
            </Banner>
          )}
        </Card>
      ) : (
        <Card
          title={product.name}
          extra={
            <Button variant="secondary" size="sm" onClick={() => setProduct(null)}>
              Changer de produit
            </Button>
          }
        >
          {sources.length === 0 ? (
            <Banner tone="warning" title="Aucun stock à déplacer">
              <p>Ce produit n’a aucune unité en stock.</p>
            </Banner>
          ) : (
            <>
              <div className={common.lineGrid}>
                <Select
                  label="Lot et emplacement d’origine"
                  required
                  value={lineKey}
                  onChange={(e) => {
                    setLineKey(e.target.value);
                    setConfirmCold(false);
                  }}
                  options={sources.map((l) => ({
                    value: `${l.lotId}-${l.location.id}`,
                    label: `${l.location.name} — lot ${l.lotNumber || '—'}${l.expiryDate ? ` (${formatDate(l.expiryDate)})` : ''} — ${l.quantity} disponible(s)`,
                  }))}
                />
                <Select
                  label="Destination"
                  required
                  placeholder="Choisir…"
                  value={toId === null ? '' : String(toId)}
                  onChange={(e) => {
                    setToId(e.target.value ? Number(e.target.value) : null);
                    setConfirmCold(false);
                  }}
                  options={locationOptions(locs, (l) => l.id !== source?.location.id)}
                />
                <NumberField
                  label="Quantité à déplacer"
                  required
                  min={1}
                  max={source?.quantity}
                  value={quantity}
                  unit={product.stockUnit}
                  onChange={setQuantity}
                />
                <Field
                  label="Note (facultatif)"
                  hint="Aucune information patient."
                  maxLength={140}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
              {coldNeeded && (
                <Banner tone="warning" title="Produit à conserver au froid" live="polite">
                  <p>
                    <StatusBadge status="cold" /> La destination n’est pas un réfrigérateur.
                  </p>
                  <Checkbox
                    label="Je confirme le transfert hors du réfrigérateur"
                    checked={confirmCold}
                    onChange={(e) => setConfirmCold(e.target.checked)}
                  />
                </Banner>
              )}
              <ErrorNote error={submit.error} title="Le transfert n’a pas été enregistré" />
              {showProblems && problems.length > 0 && (
                <Banner tone="warning" title="À corriger avant de continuer" live="assertive">
                  <ul>
                    {problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </Banner>
              )}
              <Button
                icon="transfer"
                isLoading={submit.isPending}
                disabled={guard.disabled}
                title={guard.reason}
                onClick={() => void send()}
              >
                Enregistrer le transfert
              </Button>
            </>
          )}
        </Card>
      )}
    </>
  );
}
