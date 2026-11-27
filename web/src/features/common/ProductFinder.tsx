import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import type { ApiError } from '../../api/errors.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Field } from '../../design/components/Field.js';
import { formatNumber } from '../../i18n/format.js';
import { CameraScanner, ScanField } from '../../scan/index.js';
import styles from './common.module.css';
import { useDebounced } from './helpers.js';
import { ErrorNote } from './QueryView.js';

export type ScanResult = RouteResponse<'resolveScan'>;

export interface PickedProduct {
  id: number;
  name: string;
}

/** Données lues dans un code GS1 (lot, péremption) transmises avec le produit choisi. */
export interface PickedScan {
  lotNumber?: string;
  expiryDate?: string;
}

export interface ProductFinderProps {
  onPick: (product: PickedProduct, scan?: PickedScan) => void;
  /** Propose le scan (douchette, saisie, caméra). Défaut : oui. */
  scan?: boolean;
  label?: string;
  /** Produits archivés proposés ? Défaut : non. */
  includeArchived?: boolean;
}

/** Résolution d'une lecture brute en produit via l'API (`/scan/resolve`). */
export function useScanResolve(): {
  resolve: (raw: string) => Promise<ScanResult | undefined>;
  isPending: boolean;
  error: ApiError | null;
} {
  const api = useApi();
  const m = useMutation((raw: string) => api.call('resolveScan', { body: { raw } }));
  return { resolve: m.run, isPending: m.isPending, error: m.error };
}

/**
 * Choix d'un produit : scan (douchette, caméra, saisie du code) ou recherche par nom.
 * Un code inconnu propose de créer le produit.
 */
export function ProductFinder({
  onPick,
  scan = true,
  label = 'Rechercher un produit par son nom',
  includeArchived = false,
}: ProductFinderProps): ReactElement {
  const [q, setQ] = useState('');
  const [camera, setCamera] = useState(false);
  const [unknown, setUnknown] = useState<string | null>(null);
  const debounced = useDebounced(q.trim());
  const { resolve, error } = useScanResolve();
  const results = useApiQuery(
    'listProducts',
    { query: { q: debounced, pageSize: 8, sort: 'name', includeArchived } },
    { enabled: debounced.length >= 2 },
  );

  const handleRaw = async (raw: string): Promise<void> => {
    setUnknown(null);
    const r = await resolve(raw);
    if (!r) return;
    if (!r.product) {
      setUnknown(raw);
      return;
    }
    onPick(
      { id: r.product.id, name: r.product.name },
      {
        ...(r.parsed.lot ? { lotNumber: r.parsed.lot } : {}),
        ...(r.parsed.expiry ? { expiryDate: r.parsed.expiry } : {}),
      },
    );
  };

  return (
    <div>
      {scan && (
        <div className={styles.scanBlock}>
          <ScanField
            onScan={({ raw }) => {
              void handleRaw(raw);
            }}
          />
          <div className="cluster">
            <Button
              variant="secondary"
              icon="scan"
              aria-pressed={camera}
              onClick={() => setCamera((c) => !c)}
            >
              {camera ? 'Arrêter la caméra' : 'Scanner avec la caméra'}
            </Button>
          </div>
          {camera && (
            <CameraScanner
              onRead={(raw) => void handleRaw(raw)}
              onUnavailable={() => setCamera(false)}
            />
          )}
        </div>
      )}
      <ErrorNote error={error} title="Code non reconnu" />
      {unknown !== null && (
        <Banner
          tone="warning"
          title="Ce code n’est associé à aucun produit"
          live="polite"
          actions={
            <Link to={`/produits/nouveau?code=${encodeURIComponent(unknown)}`}>
              Créer un produit avec ce code
            </Link>
          }
        >
          <p>Cherchez le produit par son nom ou créez-le.</p>
        </Banner>
      )}
      <Field
        type="search"
        label={label}
        hint="Saisissez au moins 2 lettres."
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoComplete="off"
      />
      {debounced.length >= 2 && results.data && (
        <ul className={styles.pickList} aria-label="Produits trouvés">
          {results.data.items.map((p) => (
            <li key={p.id}>
              <Button
                variant="secondary"
                fullWidth
                onClick={() => onPick({ id: p.id, name: p.name })}
              >
                {`${p.name} (${formatNumber(p.totalQty)} ${p.stockUnit} en stock)`}
              </Button>
            </li>
          ))}
          {results.data.items.length === 0 && (
            <li className={styles.pickMeta} role="status">
              Aucun produit ne correspond à « {debounced} ».{' '}
              <Link to="/produits/nouveau">Créer un produit</Link>
            </li>
          )}
        </ul>
      )}
      {results.error && <ErrorNote error={results.error} title="Recherche impossible" />}
    </div>
  );
}
