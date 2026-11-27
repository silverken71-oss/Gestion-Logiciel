import type { AlertSeverity, AlertType, ProductState } from '@gestion-stock/shared/contracts/enums';
import type { IconName } from '../icons/Icon.js';

/**
 * Vocabulaire visuel des états (§7) : chaque état = couleur + icône (forme distincte) + texte.
 */
export type StatusKind =
  | 'ok'
  | 'low'
  | 'expiring'
  | 'out'
  | 'expired'
  | 'critical'
  | 'warning'
  | 'info'
  | 'cold'
  | 'narcotic'
  | 'neutral';

export const STATUS_DEFS: Record<StatusKind, { icon: IconName; label: string }> = {
  ok: { icon: 'check', label: 'En stock' },
  low: { icon: 'triangle', label: 'Stock bas' },
  expiring: { icon: 'clock', label: 'Péremption proche' },
  out: { icon: 'octagon', label: 'Rupture' },
  expired: { icon: 'octagon', label: 'Périmé' },
  critical: { icon: 'octagon', label: 'Critique' },
  warning: { icon: 'triangle', label: 'Attention' },
  info: { icon: 'info', label: 'Information' },
  cold: { icon: 'snowflake', label: 'Froid' },
  narcotic: { icon: 'shield', label: 'Stupéfiant' },
  neutral: { icon: 'info', label: 'Neutre' },
};

const PRODUCT_STATE: Record<ProductState, StatusKind> = {
  OK: 'ok',
  STOCK_BAS: 'low',
  RUPTURE: 'out',
  PEREMPTION_PROCHE: 'expiring',
  PERIME: 'expired',
};

const ALERT_TYPE: Record<AlertType, { kind: StatusKind; label: string }> = {
  RUPTURE: { kind: 'out', label: 'Rupture' },
  STOCK_BAS: { kind: 'low', label: 'Stock bas' },
  PEREMPTION_PROCHE: { kind: 'expiring', label: 'Péremption proche' },
  PERIME: { kind: 'expired', label: 'Périmé' },
  CONTROLE_TROUSSE_RETARD: { kind: 'warning', label: 'Contrôle en retard' },
  TROUSSE_INCOMPLETE: { kind: 'warning', label: 'Trousse incomplète' },
};

const SEVERITY: Record<AlertSeverity, { kind: StatusKind; label: string }> = {
  critical: { kind: 'critical', label: 'Critique' },
  warning: { kind: 'warning', label: 'Attention' },
  info: { kind: 'info', label: 'Information' },
};

export function productStateStatus(state: ProductState): StatusKind {
  return PRODUCT_STATE[state];
}

export function alertTypeStatus(type: AlertType): { kind: StatusKind; label: string } {
  return ALERT_TYPE[type];
}

export function severityStatus(severity: AlertSeverity): { kind: StatusKind; label: string } {
  return SEVERITY[severity];
}

/** Libellé d'échéance : « Périmé depuis 3 j », « Périme aujourd'hui », « Périme dans 6 j ». */
export function expiryLabel(daysLeft: number): string {
  if (daysLeft < 0) return `Périmé depuis ${-daysLeft} j`;
  if (daysLeft === 0) return 'Périme aujourd’hui';
  return `Périme dans ${daysLeft} j`;
}
