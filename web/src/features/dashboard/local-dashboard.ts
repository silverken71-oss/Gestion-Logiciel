import type { RouteResponse } from '@gestion-stock/shared';
import type { DesiredAlert } from '@gestion-stock/shared/domain/alert-rules';
import type { QueryState } from '../../api/use-query.js';
import type { LocalLookup } from '../../offline/local-lookup.js';
import { countByType } from '../common/offline-views.js';
import { daysUntil } from '../common/helpers.js';

const SOON_LIMIT = 8;
const ORDER_LIMIT = 6;

function ready<T>(data: T): QueryState<T> {
  return { data, error: null, isLoading: false, reload: () => undefined };
}

export interface LocalDashboard {
  summary: QueryState<RouteResponse<'alertSummary'>>;
  soon: QueryState<RouteResponse<'listStock'>>;
  orders: QueryState<RouteResponse<'orderSuggestions'>>;
}

/** Données du tableau de bord reconstruites depuis l'instantané local (hors ligne). */
export function localDashboard(
  lookup: LocalLookup,
  alerts: readonly DesiredAlert[],
  soonDays: number,
): LocalDashboard {
  const critical = alerts.filter((a) => a.severity === 'critical').length;
  const warning = alerts.filter((a) => a.severity === 'warning').length;
  const info = alerts.filter((a) => a.severity === 'info').length;
  const summaries = lookup.summaries();

  const soonLines = summaries
    .flatMap((s) =>
      s.lots
        .filter((l) => l.expiryDate !== null && daysUntil(l.expiryDate) <= soonDays)
        .map((l) => ({ s, l })),
    )
    .sort((a, b) => (a.l.expiryDate ?? '').localeCompare(b.l.expiryDate ?? ''));
  const items = soonLines.slice(0, SOON_LIMIT).map(({ s, l }) => ({
    product: {
      id: s.product.id,
      name: s.product.name,
      stockUnit: s.product.stockUnit,
      coldChain: s.product.coldChain,
      narcotic: s.product.narcotic,
    },
    lot: { id: l.lotId, lotNumber: l.lotNumber, expiryDate: l.expiryDate },
    location: {
      id: l.locations[0]?.locationId ?? 0,
      name: l.locations[0]?.locationName ?? '',
      type: 'autre' as const,
    },
    quantity: l.quantity,
    state: l.expired ? ('PERIME' as const) : ('PEREMPTION_PROCHE' as const),
    daysToExpiry: l.expiryDate ? daysUntil(l.expiryDate) : null,
  }));

  const lines = summaries
    .filter((s) => s.state !== 'OK')
    .slice(0, ORDER_LIMIT)
    .map((s) => ({
      productId: s.product.id,
      productName: s.product.name,
      stockUnit: s.product.stockUnit,
      packSize: 1,
      totalQty: s.usableQuantity,
      lowThreshold: s.product.lowThreshold,
      targetQty: s.product.targetQty,
      suggestedQty: Math.max(0, s.product.targetQty - s.usableQuantity),
      reasons: [s.state === 'RUPTURE' ? ('RUPTURE' as const) : ('STOCK_BAS' as const)],
    }));

  return {
    summary: ready({ critical, warning, info, byType: countByType(alerts) }),
    soon: ready({ items, total: soonLines.length, page: 1, pageSize: SOON_LIMIT }),
    orders: ready({ groups: lines.length ? [{ supplier: null, lines }] : [] }),
  };
}
