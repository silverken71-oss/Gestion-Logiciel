/**
 * Règles d'alerte PURES (§6, besoins §5.1) : aucune E/S, aucune dépendance serveur.
 * Réutilisé tel quel par le serveur (recalcul transactionnel) et par le navigateur hors ligne
 * (recalcul local sur l'instantané, à la date du jour du poste).
 */
import type { AlertSeverity, AlertType } from '../contracts/enums.js';

// ---------------------------------------------------------------------------------------------
// Dates (jour local au fuseau du cabinet, format `YYYY-MM-DD`)
// ---------------------------------------------------------------------------------------------

/** Date locale `YYYY-MM-DD` d'un instant dans un fuseau IANA. */
export function localDate(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Heure locale `HH:MM` d'un instant dans un fuseau IANA. */
export function localTimeOfDay(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('hour')}:${get('minute')}`;
}

function dayNumber(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Nombre de jours entiers de `from` à `to` (négatif si `to` précède `from`). Insensible au DST. */
export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

/** `date + days` (jours calendaires). */
export function addDays(date: string, days: number): string {
  return new Date((dayNumber(date) + days) * 86_400_000).toISOString().slice(0, 10);
}

/** 1 = lundi … 7 = dimanche, pour une date `YYYY-MM-DD`. */
export function isoWeekday(date: string): number {
  const dow = new Date(dayNumber(date) * 86_400_000).getUTCDay();
  return dow === 0 ? 7 : dow;
}

// ---------------------------------------------------------------------------------------------
// Types d'entrée / sortie
// ---------------------------------------------------------------------------------------------

export interface AlertProduct {
  id: number;
  name: string;
  lowThreshold: number;
  hadStock: boolean;
  sample: boolean;
  archived: boolean;
}

/** Ligne de stock avec quantité > 0 (un lot dans un emplacement). */
export interface AlertStockLine {
  productId: number;
  lotId: number;
  lotNumber: string;
  /** `YYYY-MM-DD` ou `null` (aucune alerte de péremption). */
  expiryDate: string | null;
  locationId: number;
  quantity: number;
}

export interface AlertKit {
  locationId: number;
  name: string;
  /** Périodicité propre ; `null` = valeur par défaut des réglages. */
  checkPeriodDays: number | null;
  /** Instant ISO du dernier contrôle, `null` si jamais contrôlée. */
  lastCheckedAt: string | null;
  items: { productId: number; targetQty: number }[];
}

export interface AlertSnapshot {
  products: AlertProduct[];
  stock: AlertStockLine[];
  kits: AlertKit[];
}

export interface AlertSettings {
  expiryTiers: readonly number[];
  defaultKitPeriodDays: number;
  timezone: string;
}

export interface DesiredAlert {
  type: AlertType;
  /** Clé de déduplication (une seule alerte ACTIVE par clé). */
  dedupKey: string;
  productId: number | null;
  lotId: number | null;
  locationId: number | null;
  tierDays: number | null;
  severity: AlertSeverity;
  details: Record<string, string | number | boolean | null>;
}

export const SEVERITY_RANK: Record<AlertSeverity, number> = { info: 0, warning: 1, critical: 2 };

/** Gravité d'un palier de péremption : ≤ 7 j critique, ≤ 30 j avertissement, sinon information. */
export function tierSeverity(tierDays: number): AlertSeverity {
  if (tierDays <= 7) return 'critical';
  if (tierDays <= 30) return 'warning';
  return 'info';
}

/** Plus petit palier `p` tel que `daysLeft ≤ p`, ou `null` (hors de tous les paliers). */
export function applicableTier(daysLeft: number, tiers: readonly number[]): number | null {
  let best: number | null = null;
  for (const t of tiers) if (daysLeft <= t && (best === null || t < best)) best = t;
  return best;
}

/** Clé de déduplication (≤ 100 caractères). */
export const dedupKeys = {
  rupture: (productId: number) => `RUPTURE|p:${productId}`,
  stockBas: (productId: number) => `STOCK_BAS|p:${productId}`,
  perime: (lotId: number) => `PERIME|lot:${lotId}`,
  peremptionProche: (lotId: number) => `PEREMPTION_PROCHE|lot:${lotId}`,
  controle: (locationId: number) => `CONTROLE_TROUSSE_RETARD|loc:${locationId}`,
  trousseIncomplete: (locationId: number, productId: number) =>
    `TROUSSE_INCOMPLETE|loc:${locationId}|p:${productId}`,
} as const;

// ---------------------------------------------------------------------------------------------
// Calcul
// ---------------------------------------------------------------------------------------------

/**
 * Alertes qui DOIVENT exister à la date `today` (`YYYY-MM-DD`, jour local du cabinet).
 * Un lot dont la date vaut `today` expire aujourd'hui (palier le plus bas) ; périmé dès J+1.
 */
export function computeAlerts(
  snapshot: AlertSnapshot,
  today: string,
  settings: AlertSettings,
): DesiredAlert[] {
  const out: DesiredAlert[] = [];
  const products = new Map(snapshot.products.filter((p) => !p.archived).map((p) => [p.id, p]));
  const tiers = [...settings.expiryTiers];

  const isExpired = (l: AlertStockLine): boolean => l.expiryDate !== null && l.expiryDate < today;

  // Quantité utilisable par produit (lots non périmés, tous emplacements).
  const usable = new Map<number, number>();
  for (const l of snapshot.stock) {
    if (l.quantity <= 0 || !products.has(l.productId) || isExpired(l)) continue;
    usable.set(l.productId, (usable.get(l.productId) ?? 0) + l.quantity);
  }

  for (const p of products.values()) {
    if (p.sample) continue;
    const q = usable.get(p.id) ?? 0;
    const base = { productId: p.id, lotId: null, locationId: null } as const;
    if (q === 0 && (p.lowThreshold > 0 || p.hadStock)) {
      out.push({
        ...base,
        type: 'RUPTURE',
        dedupKey: dedupKeys.rupture(p.id),
        tierDays: null,
        severity: 'critical',
        details: { productName: p.name, quantity: 0, lowThreshold: p.lowThreshold },
      });
    } else if (q > 0 && q <= p.lowThreshold) {
      out.push({
        ...base,
        type: 'STOCK_BAS',
        dedupKey: dedupKeys.stockBas(p.id),
        tierDays: null,
        severity: 'warning',
        details: { productName: p.name, quantity: q, lowThreshold: p.lowThreshold },
      });
    }
  }

  // Péremptions : une alerte par lot (quantités cumulées tous emplacements).
  const lots = new Map<number, { line: AlertStockLine; quantity: number }>();
  for (const l of snapshot.stock) {
    if (l.quantity <= 0 || l.expiryDate === null || !products.has(l.productId)) continue;
    const cur = lots.get(l.lotId);
    if (cur) cur.quantity += l.quantity;
    else lots.set(l.lotId, { line: l, quantity: l.quantity });
  }
  for (const { line, quantity } of lots.values()) {
    const expiry = line.expiryDate as string;
    const product = products.get(line.productId) as AlertProduct;
    const details = {
      productName: product.name,
      lotNumber: line.lotNumber,
      expiryDate: expiry,
      quantity,
    };
    if (expiry < today) {
      out.push({
        type: 'PERIME',
        dedupKey: dedupKeys.perime(line.lotId),
        productId: line.productId,
        lotId: line.lotId,
        locationId: null,
        tierDays: null,
        severity: 'critical',
        details: { ...details, daysOverdue: daysBetween(expiry, today) },
      });
      continue;
    }
    const daysLeft = daysBetween(today, expiry);
    const tier = applicableTier(daysLeft, tiers);
    if (tier === null) continue;
    out.push({
      type: 'PEREMPTION_PROCHE',
      dedupKey: dedupKeys.peremptionProche(line.lotId),
      productId: line.productId,
      lotId: line.lotId,
      locationId: null,
      tierDays: tier,
      severity: daysLeft === 0 ? 'critical' : tierSeverity(tier),
      details: { ...details, daysLeft },
    });
  }

  // Trousses.
  for (const kit of snapshot.kits) {
    const period = kit.checkPeriodDays ?? settings.defaultKitPeriodDays;
    const last = kit.lastCheckedAt
      ? localDate(new Date(kit.lastCheckedAt), settings.timezone)
      : null;
    const lateBy = last === null ? null : daysBetween(last, today) - period;
    if (last === null || (lateBy as number) > 0) {
      out.push({
        type: 'CONTROLE_TROUSSE_RETARD',
        dedupKey: dedupKeys.controle(kit.locationId),
        productId: null,
        lotId: null,
        locationId: kit.locationId,
        tierDays: null,
        severity: 'warning',
        details: {
          locationName: kit.name,
          periodDays: period,
          lastCheckedOn: last,
          daysLate: lateBy,
        },
      });
    }

    const present = new Map<number, number>();
    const expired = new Map<number, number>();
    for (const l of snapshot.stock) {
      if (l.locationId !== kit.locationId || l.quantity <= 0 || !products.has(l.productId))
        continue;
      const bucket = isExpired(l) ? expired : present;
      bucket.set(l.productId, (bucket.get(l.productId) ?? 0) + l.quantity);
    }
    const targets = new Map(kit.items.map((i) => [i.productId, i.targetQty]));
    const ids = new Set<number>([...targets.keys(), ...expired.keys()]);
    for (const productId of [...ids].sort((a, b) => a - b)) {
      const product = products.get(productId);
      if (!product) continue;
      const target = targets.get(productId) ?? 0;
      const have = present.get(productId) ?? 0;
      const exp = expired.get(productId) ?? 0;
      if (have >= target && exp === 0) continue;
      out.push({
        type: 'TROUSSE_INCOMPLETE',
        dedupKey: dedupKeys.trousseIncomplete(kit.locationId, productId),
        productId,
        lotId: null,
        locationId: kit.locationId,
        tierDays: null,
        severity: exp > 0 ? 'critical' : 'warning',
        details: {
          productName: product.name,
          locationName: kit.name,
          present: have,
          target,
          expiredQuantity: exp,
        },
      });
    }
  }

  return out;
}

/**
 * Compare deux états d'une même alerte : `> 0` si `next` est plus grave que `prev`
 * (gravité supérieure, ou palier plus proche à gravité égale).
 */
export function compareGravity(
  prev: { severity: AlertSeverity; tierDays: number | null },
  next: { severity: AlertSeverity; tierDays: number | null },
): number {
  const bySeverity = SEVERITY_RANK[next.severity] - SEVERITY_RANK[prev.severity];
  if (bySeverity !== 0) return bySeverity;
  if (prev.tierDays !== null && next.tierDays !== null) return prev.tierDays - next.tierDays;
  return 0;
}
