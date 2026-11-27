import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { BigAction } from '../../design/components/BigAction.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { formatDate } from '../../i18n/format.js';
import { CameraScanner, ScanField } from '../../scan/index.js';
import common from '../common/common.module.css';
import { useScanResolve, type ScanResult } from '../common/ProductFinder.js';
import { ErrorNote } from '../common/QueryView.js';
import styles from './ScanPage.module.css';

/** Scanner : lit un code (douchette, caméra, saisie) et propose l'action suivante. */
export function ScanPage(): ReactElement {
  usePageTitle('Scanner');
  const { resolve, error, isPending } = useScanResolve();
  const [camera, setCamera] = useState(false);
  const [raw, setRaw] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);

  const handle = async (code: string): Promise<void> => {
    setRaw(code);
    setResult(null);
    const r = await resolve(code);
    if (r) setResult(r);
  };

  const product = result?.product;
  return (
    <>
      <PageHeader
        title="Scanner"
        intro="Scannez un code-barres pour retrouver le produit, puis choisissez l’action."
      />
      <Card title="Lecture du code">
        <div className={common.scanBlock}>
          <ScanField onScan={({ raw: r }) => void handle(r)} />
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
            <CameraScanner onRead={(r) => void handle(r)} onUnavailable={() => setCamera(false)} />
          )}
        </div>
      </Card>
      <ErrorNote error={error} title="Code non reconnu" />
      {isPending && <p role="status">Recherche du produit…</p>}
      {result && !product && raw !== null && (
        <Banner
          tone="warning"
          live="polite"
          title="Code inconnu"
          actions={
            <Link to={`/produits/nouveau?code=${encodeURIComponent(raw)}`}>
              Créer un produit avec ce code
            </Link>
          }
        >
          <p>Aucun produit n’est associé à ce code-barres.</p>
        </Banner>
      )}
      {result && product && (
        <Card title={product.name}>
          <p className="cluster">
            {product.coldChain && <StatusBadge status="cold" />}
            {product.narcotic && <StatusBadge status="narcotic" />}
            {product.isArchived && <StatusBadge status="neutral" label="Archivé" />}
          </p>
          {(result.lot || result.parsed.lot || result.parsed.expiry) && (
            <p>
              Lot <strong>{result.lot?.lotNumber ?? result.parsed.lot ?? '—'}</strong>
              {(result.lot?.expiryDate ?? result.parsed.expiry) &&
                ` — péremption ${formatDate(result.lot?.expiryDate ?? result.parsed.expiry)}`}
            </p>
          )}
          {result.warnings.length > 0 && (
            <Banner tone="warning" title="À vérifier" live="polite">
              <ul>
                {result.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Banner>
          )}
          <div className={styles.actions}>
            <BigAction
              to={`/entree?produit=${product.id}`}
              icon="arrow-in"
              tone="in"
              label="Entrée"
              description="Réceptionner ce produit"
              disabled={product.isArchived}
            />
            <BigAction
              to={`/sortie?produit=${product.id}`}
              icon="arrow-out"
              tone="out"
              label="Sortie"
              description="Sortir ce produit"
            />
            <BigAction
              to={`/produits/${product.id}`}
              icon="box"
              tone="neutral"
              label="Fiche produit"
              description="Stock, lots, historique"
            />
          </div>
        </Card>
      )}
    </>
  );
}
