import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import type { AlertType } from '@gestion-stock/shared/contracts/enums';
import type { DesiredAlert } from '@gestion-stock/shared/domain/alert-rules';
import { Banner } from '../../design/components/Banner.js';
import { Card } from '../../design/components/Card.js';
import { DataTable } from '../../design/components/DataTable.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { Field } from '../../design/components/Field.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { alertTypeStatus, severityStatus } from '../../design/components/status.js';
import { formatDate, formatNumber } from '../../i18n/format.js';
import type { LocalLookup, ProductSummary } from '../../offline/local-lookup.js';
import { ScanField } from '../../scan/index.js';
import common from './common.module.css';

const STATE_STATUS = { OK: 'ok', STOCK_BAS: 'low', RUPTURE: 'out' } as const;

/** Nombre d'alertes locales par type. */
export function countByType(alerts: readonly DesiredAlert[]): Partial<Record<AlertType, number>> {
  const out: Partial<Record<AlertType, number>> = {};
  for (const a of alerts) out[a.type] = (out[a.type] ?? 0) + 1;
  return out;
}

/** Hors ligne : liste des produits (recherche par nom, scan) lue sur l'instantané local. */
export function OfflineProducts({ lookup }: { lookup: LocalLookup }): ReactElement {
  const [q, setQ] = useState('');
  const [scanned, setScanned] = useState<ProductSummary | null | undefined>(undefined);
  const rows = q.trim()
    ? lookup.search(q).flatMap((p) => lookup.summary(p.id) ?? [])
    : lookup.summaries();
  return (
    <>
      <Banner tone="info" title="Consultation hors ligne" live="polite">
        <p>Ces données sont celles du dernier instantané enregistré sur ce poste.</p>
      </Banner>
      <div className={common.scanBlock}>
        <ScanField
          onScan={({ raw }) => {
            const p = lookup.findByScan(raw);
            setScanned(p ? lookup.summary(p.id) : null);
          }}
        />
        {scanned === null && (
          <p role="alert">Code inconnu dans les données enregistrées sur ce poste.</p>
        )}
        {scanned && (
          <p>
            <Link to={`/produits/${scanned.product.id}`}>
              Code lu : {scanned.product.name} ({scanned.usableQuantity} {scanned.product.stockUnit}
              )
            </Link>
          </p>
        )}
      </div>
      <Field
        type="search"
        label="Recherche"
        placeholder="Nom du produit"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <DataTable
        caption="Produits (données hors ligne)"
        rows={rows}
        getRowKey={(r) => r.product.id}
        columns={[
          {
            key: 'name',
            header: 'Produit',
            isRowHeader: true,
            render: (r) => <Link to={`/produits/${r.product.id}`}>{r.product.name}</Link>,
          },
          { key: 'cat', header: 'Catégorie', render: (r) => r.product.categoryName },
          {
            key: 'qty',
            header: 'Stock utilisable',
            align: 'end',
            render: (r) => `${formatNumber(r.usableQuantity)} ${r.product.stockUnit}`,
          },
          {
            key: 'state',
            header: 'État',
            render: (r) => <StatusBadge status={STATE_STATUS[r.state]} />,
          },
          {
            key: 'exp',
            header: 'Prochaine péremption',
            render: (r) => formatDate(r.nextExpiry) || '—',
          },
        ]}
        empty={
          <EmptyState title="Aucun produit trouvé" description="Aucun produit ne correspond." />
        }
      />
    </>
  );
}

/** Hors ligne : fiche produit en lecture seule. */
export function OfflineProductSheet({
  lookup,
  productId,
}: {
  lookup: LocalLookup;
  productId: number;
}): ReactElement {
  const s = lookup.summary(productId);
  if (!s) {
    return (
      <EmptyState
        title="Produit absent des données hors ligne"
        description="Cette fiche sera disponible dès que le serveur répondra."
        action={<Link to="/produits">Retour aux produits</Link>}
      />
    );
  }
  return (
    <>
      <Banner tone="info" title="Consultation hors ligne" live="polite">
        <p>Fiche en lecture seule, d’après le dernier instantané enregistré sur ce poste.</p>
      </Banner>
      <h1>{s.product.name}</h1>
      <p className="cluster">
        <StatusBadge status={STATE_STATUS[s.state]} size="lg" />
        {s.product.coldChain && <StatusBadge status="cold" size="lg" />}
        {s.product.narcotic && <StatusBadge status="narcotic" size="lg" />}
      </p>
      <p>
        Stock utilisable : <strong>{formatNumber(s.usableQuantity)}</strong> {s.product.stockUnit}
        {s.expiredQuantity > 0 && ` (dont ${formatNumber(s.expiredQuantity)} périmé(s) à part)`}
      </p>
      <Card title="Lots en stock">
        <DataTable
          caption="Lots en stock (hors ligne)"
          captionHidden
          rows={s.lots}
          getRowKey={(l) => l.lotId}
          columns={[
            { key: 'lot', header: 'Lot', isRowHeader: true, render: (l) => l.lotNumber || '—' },
            {
              key: 'exp',
              header: 'Péremption',
              render: (l) => (
                <span>
                  {formatDate(l.expiryDate) || 'Sans date'}
                  {l.expired && <StatusBadge status="expired" />}
                </span>
              ),
            },
            {
              key: 'where',
              header: 'Emplacements',
              render: (l) => l.locations.map((x) => `${x.locationName} (${x.quantity})`).join(', '),
            },
            { key: 'qty', header: 'Quantité', align: 'end', render: (l) => l.quantity },
          ]}
          empty={<p className="text-muted">Aucun stock.</p>}
        />
      </Card>
    </>
  );
}

/** Hors ligne : alertes recalculées sur ce poste à la date du jour. */
export function OfflineAlerts({
  alerts,
  lookup,
}: {
  alerts: readonly DesiredAlert[];
  lookup: LocalLookup | null;
}): ReactElement {
  const name = (id: number | null): string | null =>
    id === null ? null : (lookup?.summary(id)?.product.name ?? null);
  return (
    <>
      <Banner tone="info" title="Alertes recalculées sur ce poste" live="polite">
        <p>Elles reposent sur le dernier instantané enregistré et sur la date du jour.</p>
      </Banner>
      <DataTable
        caption="Alertes (données hors ligne)"
        rows={alerts}
        getRowKey={(a) => a.dedupKey}
        columns={[
          {
            key: 'type',
            header: 'Alerte',
            isRowHeader: true,
            render: (a) => (
              <span className="cluster">
                <StatusBadge
                  status={alertTypeStatus(a.type).kind}
                  label={alertTypeStatus(a.type).label}
                />
                <StatusBadge
                  status={severityStatus(a.severity).kind}
                  label={severityStatus(a.severity).label}
                />
              </span>
            ),
          },
          {
            key: 'product',
            header: 'Produit',
            render: (a) =>
              a.productId !== null ? (
                <Link to={`/produits/${a.productId}`}>
                  {name(a.productId) ?? `Produit ${a.productId}`}
                </Link>
              ) : (
                '—'
              ),
          },
          { key: 'tier', header: 'Palier', render: (a) => (a.tierDays ? `${a.tierDays} j` : '—') },
        ]}
        empty={
          <EmptyState
            icon="check-circle"
            title="Aucune alerte"
            description="Rien à signaler d’après les données enregistrées."
          />
        }
      />
    </>
  );
}
