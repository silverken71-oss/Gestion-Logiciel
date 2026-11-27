import { useEffect, useState, type ReactElement } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import type { ApiError } from '../../api/errors.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { Field } from '../../design/components/Field.js';
import { NumberField } from '../../design/components/NumberField.js';
import { Select } from '../../design/components/Select.js';
import { TextAreaField } from '../../design/components/TextAreaField.js';
import { useToast } from '../../design/components/Toast.js';
import { useOffline, useWriteGuard } from '../../offline/OfflineProvider.js';
import { useCategories } from '../common/lookups.js';
import { ErrorNote, LoadError, QueryView } from '../common/QueryView.js';
import styles from './products.module.css';

interface FormState {
  name: string;
  categoryId: number | null;
  stockUnit: string;
  packSize: number | null;
  lowThreshold: number | null;
  targetQty: number | null;
  supplier: string;
  tracksLot: boolean;
  expiryRequired: boolean;
  coldChain: boolean;
  narcotic: boolean;
  sample: boolean;
  notes: string;
}

const EMPTY: FormState = {
  name: '',
  categoryId: null,
  stockUnit: 'unité',
  packSize: 1,
  lowThreshold: 0,
  targetQty: 0,
  supplier: '',
  tracksLot: false,
  expiryRequired: false,
  coldChain: false,
  narcotic: false,
  sample: false,
  notes: '',
};

type Detail = RouteResponse<'getProduct'>;

function fromDetail(p: Detail): FormState {
  return {
    name: p.name,
    categoryId: p.category.id,
    stockUnit: p.stockUnit,
    packSize: p.packSize,
    lowThreshold: p.lowThreshold,
    targetQty: p.targetQty,
    supplier: p.supplier ?? '',
    tracksLot: p.tracksLot,
    expiryRequired: p.expiryRequired,
    coldChain: p.coldChain,
    narcotic: p.narcotic,
    sample: p.sample,
    notes: p.notes ?? '',
  };
}

function fieldError(error: ApiError | null, name: string): string | undefined {
  return error?.fieldError(name);
}

interface ProductFormProps {
  initial: FormState;
  editing: Detail | null;
  initialCode: string | null;
}

function ProductForm({ initial, editing, initialCode }: ProductFormProps): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const toast = useToast();
  const guard = useWriteGuard();
  const { refresh } = useOffline();
  const categories = useCategories();
  const [form, setForm] = useState<FormState>(initial);
  const [code, setCode] = useState(initialCode ?? '');
  const [touchedFlags, setTouchedFlags] = useState(false);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const patch = (p: Partial<FormState>): void => setForm((f) => ({ ...f, ...p }));

  const activeCats = (categories.data ?? []).filter(
    (c) => !c.isArchived || c.id === form.categoryId,
  );

  // Création : les cases « lot » et « péremption » suivent la catégorie tant qu'on n'y touche pas.
  useEffect(() => {
    if (editing || touchedFlags || form.categoryId === null) return;
    const cat = categories.data?.find((c) => c.id === form.categoryId);
    if (cat)
      setForm((f) => ({
        ...f,
        tracksLot: cat.defaultTracksLot,
        expiryRequired: cat.defaultExpiryRequired,
      }));
  }, [editing, touchedFlags, form.categoryId, categories.data]);

  const save = useMutation(async () => {
    const base = {
      name: form.name.trim(),
      categoryId: form.categoryId!,
      stockUnit: form.stockUnit.trim(),
      packSize: form.packSize!,
      lowThreshold: form.lowThreshold!,
      targetQty: form.targetQty!,
      supplier: form.supplier.trim() === '' ? null : form.supplier.trim(),
      tracksLot: form.tracksLot,
      expiryRequired: form.expiryRequired,
      coldChain: form.coldChain,
      narcotic: form.narcotic,
      sample: form.sample,
      notes: form.notes.trim() === '' ? null : form.notes.trim(),
    };
    if (editing) {
      return api.call('updateProduct', {
        params: { id: editing.id },
        body: { version: editing.version, ...base },
      });
    }
    return api.call('createProduct', {
      body: { ...base, barcodes: code.trim() ? [{ value: code.trim() }] : [] },
    });
  });

  const validate = (): boolean => {
    const p: Record<string, string> = {};
    if (form.name.trim() === '') p.name = 'Saisissez le nom du produit.';
    if (form.categoryId === null) p.category = 'Choisissez une catégorie.';
    if (form.stockUnit.trim() === '') p.stockUnit = 'Saisissez l’unité (boîte, flacon, unité…).';
    if (form.packSize === null || form.packSize < 1) p.packSize = 'Au moins 1.';
    if (form.lowThreshold === null || form.lowThreshold < 0)
      p.lowThreshold = 'Saisissez 0 ou plus.';
    if (form.targetQty === null || form.targetQty < 0) p.targetQty = 'Saisissez 0 ou plus.';
    setProblems(p);
    return Object.keys(p).length === 0;
  };

  const submit = async (): Promise<void> => {
    if (!validate()) return;
    const result = await save.run();
    if (result) {
      void refresh().catch(() => undefined);
      toast.show({ title: editing ? 'Produit modifié' : 'Produit créé', message: result.name });
      void navigate(`/produits/${result.id}`);
    }
  };

  const err = (key: string, api?: string): string | undefined =>
    problems[key] ?? fieldError(save.error, api ?? key);

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {categories.error && <LoadError error={categories.error} onRetry={categories.reload} />}
      <Card title="Identification">
        <Field
          label="Nom du produit"
          required
          value={form.name}
          maxLength={200}
          error={err('name')}
          onChange={(e) => patch({ name: e.target.value })}
        />
        <Select
          label="Catégorie"
          required
          placeholder="Choisir…"
          value={form.categoryId === null ? '' : String(form.categoryId)}
          error={err('category', 'categoryId')}
          onChange={(e) => patch({ categoryId: e.target.value ? Number(e.target.value) : null })}
          options={activeCats.map((c) => ({ value: String(c.id), label: c.name }))}
        />
        {!editing && (
          <Field
            label="Code-barres (facultatif)"
            hint="Scannez ou tapez le code : le produit sera retrouvé au scan."
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="off"
          />
        )}
        <Field
          label="Fournisseur (facultatif)"
          value={form.supplier}
          maxLength={100}
          onChange={(e) => patch({ supplier: e.target.value })}
        />
      </Card>
      <Card title="Quantités">
        <Field
          label="Unité de stock"
          required
          hint="Par exemple : boîte, flacon, unité."
          value={form.stockUnit}
          maxLength={30}
          error={err('stockUnit')}
          onChange={(e) => patch({ stockUnit: e.target.value })}
        />
        <NumberField
          label="Unités par conditionnement"
          required
          hint="Nombre d’unités de stock dans une boîte reçue du fournisseur."
          min={1}
          value={form.packSize}
          error={err('packSize')}
          onChange={(v) => patch({ packSize: v })}
        />
        <NumberField
          label="Seuil d’alerte"
          required
          hint="Une alerte « stock bas » apparaît sous cette quantité."
          min={0}
          value={form.lowThreshold}
          error={err('lowThreshold')}
          onChange={(v) => patch({ lowThreshold: v })}
        />
        <NumberField
          label="Quantité cible"
          required
          hint="Stock à retrouver après une commande."
          min={0}
          value={form.targetQty}
          error={err('targetQty')}
          onChange={(v) => patch({ targetQty: v })}
        />
      </Card>
      <Card title="Suivi et conservation">
        <div className={styles.checks}>
          <Checkbox
            label="Suivi par numéro de lot"
            checked={form.tracksLot}
            disabled={editing?.hadStock === true}
            hint={
              editing?.hadStock ? 'Non modifiable : du stock a déjà été enregistré.' : undefined
            }
            onChange={(e) => {
              setTouchedFlags(true);
              patch({ tracksLot: e.target.checked });
            }}
          />
          <Checkbox
            label="Date de péremption obligatoire"
            checked={form.expiryRequired}
            onChange={(e) => {
              setTouchedFlags(true);
              patch({ expiryRequired: e.target.checked });
            }}
          />
          <Checkbox
            label="Chaîne du froid (réfrigérateur)"
            checked={form.coldChain}
            onChange={(e) => patch({ coldChain: e.target.checked })}
          />
          <Checkbox
            label="Stupéfiant"
            checked={form.narcotic}
            onChange={(e) => patch({ narcotic: e.target.checked })}
          />
          <Checkbox
            label="Échantillon"
            checked={form.sample}
            onChange={(e) => patch({ sample: e.target.checked })}
          />
        </div>
        <TextAreaField
          label="Note (facultatif)"
          patientWarning
          maxLength={140}
          value={form.notes}
          onChange={(e) => patch({ notes: e.target.value })}
        />
      </Card>
      <ErrorNote error={save.error} title="Le produit n’a pas été enregistré" />
      {Object.keys(problems).length > 0 && (
        <Banner tone="warning" title="Informations à compléter" live="assertive">
          <p>Corrigez les champs signalés.</p>
        </Banner>
      )}
      <div className="cluster">
        <Button
          type="submit"
          icon="check"
          isLoading={save.isPending}
          disabled={guard.disabled}
          title={guard.reason}
        >
          {editing ? 'Enregistrer les modifications' : 'Créer le produit'}
        </Button>
        <Button variant="secondary" onClick={() => void navigate(-1)}>
          Annuler
        </Button>
      </div>
    </form>
  );
}

/** Création et modification d'un produit (tout utilisateur, §8.4). */
export function ProductFormPage(): ReactElement {
  const { id } = useParams();
  const [params] = useSearchParams();
  const productId = id ? Number(id) : null;
  const query = useApiQuery(
    'getProduct',
    { params: { id: productId ?? 0 } },
    { enabled: productId !== null },
  );
  usePageTitle(productId ? 'Modifier un produit' : 'Nouveau produit');
  const title = productId ? 'Modifier le produit' : 'Nouveau produit';
  if (productId === null) {
    return (
      <>
        <PageHeader title={title} />
        <ProductForm initial={EMPTY} editing={null} initialCode={params.get('code')} />
      </>
    );
  }
  return (
    <>
      <PageHeader title={title} />
      <QueryView query={query}>
        {(p) => (
          <ProductForm key={p.version} initial={fromDetail(p)} editing={p} initialCode={null} />
        )}
      </QueryView>
    </>
  );
}
