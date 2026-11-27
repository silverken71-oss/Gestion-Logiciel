import { useState, type FormEvent, type ReactElement } from 'react';
import { Link, useNavigate } from 'react-router';
import { usePageTitle } from '../../app/page-title.js';
import { useApiQuery } from '../../api/use-query.js';
import { BigAction } from '../../design/components/BigAction.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { Field } from '../../design/components/Field.js';
import { Icon, type IconName } from '../../design/icons/Icon.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { expiryLabel } from '../../design/components/status.js';
import { formatDate, formatNumber, plural } from '../../i18n/format.js';
import { useOffline } from '../../offline/OfflineProvider.js';
import { useCurrentUser } from '../../session/session-context.js';
import { localDashboard } from './local-dashboard.js';
import { todayIso } from '../common/helpers.js';
import { QueryView } from '../common/QueryView.js';
import common from '../common/common.module.css';
import styles from './DashboardPage.module.css';

interface StatProps {
  to: string;
  icon: IconName;
  label: string;
  value: number | undefined;
  tone: 'Out' | 'Low' | 'Expiring' | 'Ok';
}

function Stat({ to, icon, label, value, tone }: StatProps): ReactElement {
  return (
    <Link to={to} className={`${common.stat} ${common[`tone${tone}`]}`}>
      <span className={common.statLabel}>
        <Icon name={icon} size={22} />
        {label}
      </span>
      <span className={common.statValue}>{value === undefined ? '…' : formatNumber(value)}</span>
    </Link>
  );
}

const SOON_DAYS = 30;

/** Tableau de bord (§7.1) : chiffres clés, actions rapides, produits à commander et à surveiller. */
export function DashboardPage(): ReactElement {
  const me = useCurrentUser();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  usePageTitle('Accueil');
  const off = useOffline();
  const offline = off.mode === 'offline';
  const remote = { enabled: !offline };
  const summaryQ = useApiQuery('alertSummary', undefined, remote);
  const soonQ = useApiQuery(
    'listStock',
    { query: { expiresBefore: todayIso(SOON_DAYS), sort: 'expiry', pageSize: 8 } },
    remote,
  );
  const ordersQ = useApiQuery('orderSuggestions', undefined, remote);
  const local = offline && off.lookup ? localDashboard(off.lookup, off.alerts, SOON_DAYS) : null;
  const summary = local?.summary ?? summaryQ;
  const soon = local?.soon ?? soonQ;
  const orders = local?.orders ?? ordersQ;
  const byType = summary.data?.byType ?? {};
  const loaded = summary.data !== undefined;

  const submitSearch = (e: FormEvent): void => {
    e.preventDefault();
    const q = search.trim();
    void navigate(q ? `/produits?q=${encodeURIComponent(q)}` : '/produits');
  };

  return (
    <>
      <PageHeader
        title={`Bonjour ${me.user.displayName}`}
        intro="Voici l’état du stock du cabinet."
      />

      <div className={styles.actions}>
        <BigAction
          to="/entree"
          icon="arrow-in"
          tone="in"
          label="Entrée de stock"
          description="Réceptionner une livraison"
        />
        <BigAction
          to="/sortie"
          icon="arrow-out"
          tone="out"
          label="Sortie de stock"
          description="Soin, casse, périmé"
        />
        <BigAction to="/scanner" icon="scan" label="Scanner" description="Lire un code-barres" />
        <BigAction
          to="/inventaires"
          icon="clipboard"
          tone="neutral"
          label="Inventaire"
          description="Compter un emplacement"
        />
      </div>

      <form
        role="search"
        aria-label="Recherche rapide"
        onSubmit={submitSearch}
        className={styles.search}
      >
        <Field
          type="search"
          label="Recherche rapide d’un produit"
          placeholder="Nom du produit"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Button type="submit" icon="search">
          Chercher
        </Button>
      </form>

      <h2 className={styles.sectionTitle}>Chiffres clés</h2>
      <div className={common.stats}>
        <Stat
          to="/alertes?type=RUPTURE"
          icon="octagon"
          label="Ruptures"
          value={loaded ? (byType.RUPTURE ?? 0) : undefined}
          tone="Out"
        />
        <Stat
          to="/alertes?type=STOCK_BAS"
          icon="triangle"
          label="Stocks bas"
          value={loaded ? (byType.STOCK_BAS ?? 0) : undefined}
          tone="Low"
        />
        <Stat
          to="/alertes?type=PERIME"
          icon="octagon"
          label="Périmés"
          value={loaded ? (byType.PERIME ?? 0) : undefined}
          tone="Out"
        />
        <Stat
          to="/lots?jours=30"
          icon="clock"
          label={`Péremptions sous ${SOON_DAYS} j`}
          value={soon.data?.total}
          tone="Expiring"
        />
        <Stat
          to="/trousses"
          icon="kit"
          label="Trousses en retard"
          value={loaded ? (byType.CONTROLE_TROUSSE_RETARD ?? 0) : undefined}
          tone="Low"
        />
      </div>
      {summary.error && summary.data === undefined && (
        <p role="alert" className="text-muted">
          Les chiffres clés n’ont pas pu être chargés : {summary.error.message}{' '}
          <Button variant="ghost" size="sm" onClick={summary.reload}>
            Réessayer
          </Button>
        </p>
      )}

      <div className={common.split}>
        <Card
          title="À recommander"
          extra={
            <Link to="/a-commander" className={common.extraLink}>
              Voir la liste complète
            </Link>
          }
        >
          <QueryView query={orders}>
            {(data) => {
              const lines = data.groups.flatMap((g) => g.lines).slice(0, 6);
              if (lines.length === 0) {
                return (
                  <EmptyState
                    headingLevel={3}
                    icon="check-circle"
                    title="Rien à commander"
                    description="Tous les stocks sont au-dessus de leur seuil."
                  />
                );
              }
              return (
                <ul className={common.plainList}>
                  {lines.map((l) => (
                    <li key={l.productId}>
                      <Link to={`/produits/${l.productId}`} className={common.linkRow}>
                        {l.productName}
                      </Link>
                      <span>
                        {plural(l.suggestedQty, l.stockUnit)} à commander{' '}
                        <StatusBadge status={l.totalQty === 0 ? 'out' : 'low'} />
                      </span>
                    </li>
                  ))}
                </ul>
              );
            }}
          </QueryView>
        </Card>

        <Card
          title="Bientôt périmés"
          extra={
            <Link to="/lots?jours=30" className={common.extraLink}>
              Voir tous les lots
            </Link>
          }
        >
          <QueryView query={soon}>
            {(data) =>
              data.items.length === 0 ? (
                <EmptyState
                  headingLevel={3}
                  icon="check-circle"
                  title="Aucune péremption proche"
                  description={`Aucun lot ne périme dans les ${SOON_DAYS} prochains jours.`}
                />
              ) : (
                <ul className={common.plainList}>
                  {data.items.map((l) => (
                    <li key={`${l.lot.id}-${l.location.id}`}>
                      <span>
                        <Link to={`/produits/${l.product.id}`} className={common.linkRow}>
                          {l.product.name}
                        </Link>
                        <br />
                        <span className="text-muted">
                          Lot {l.lot.lotNumber || '—'} · {l.location.name} ·{' '}
                          {plural(l.quantity, l.product.stockUnit)} · {formatDate(l.lot.expiryDate)}
                        </span>
                      </span>
                      <StatusBadge
                        status={
                          l.daysToExpiry !== null && l.daysToExpiry < 0 ? 'expired' : 'expiring'
                        }
                        label={l.daysToExpiry === null ? undefined : expiryLabel(l.daysToExpiry)}
                      />
                    </li>
                  ))}
                </ul>
              )
            }
          </QueryView>
        </Card>
      </div>
    </>
  );
}
