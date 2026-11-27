/**
 * Consultation locale de l'instantané (§7.1) : alertes recalculées à la date du jour du poste,
 * recherche par nom, lecture d'un code-barres, fiche produit. Fonctions pures, sans E/S.
 */
import { parseBarcode } from '@gestion-stock/shared/barcode';
import {
  SEVERITY_RANK,
  computeAlerts,
  localDate,
  type AlertSnapshot,
  type DesiredAlert,
} from '@gestion-stock/shared/domain/alert-rules';
import type { OfflineSnapshot } from '@gestion-stock/shared/schemas/offline';

type Product = OfflineSnapshot['products'][number];

/** Instantané au format d'entrée du moteur d'alertes partagé. */
export function toAlertSnapshot(s: OfflineSnapshot): AlertSnapshot {
  const lots = new Map(s.lots.map((l) => [l.id, l]));
  const productIds = new Set(s.products.map((p) => p.id));
  return {
    products: s.products.map((p) => ({
      id: p.id,
      name: p.name,
      lowThreshold: p.lowThreshold,
      hadStock: p.hadStock,
      sample: p.sample,
      archived: false,
    })),
    stock: s.stockLines.flatMap((line) => {
      const lot = lots.get(line.lotId);
      if (!lot || !productIds.has(lot.productId)) return [];
      return [
        {
          productId: lot.productId,
          lotId: lot.id,
          lotNumber: lot.lotNumber,
          expiryDate: lot.expiryDate,
          locationId: line.locationId,
          quantity: line.quantity,
        },
      ];
    }),
    kits: s.locations
      .filter((l) => l.type === 'trousse_urgence' || l.type === 'trousse_visite')
      .map((l) => ({
        locationId: l.id,
        name: l.name,
        checkPeriodDays: l.checkPeriodDays,
        lastCheckedAt: l.lastCheckAt,
        items: s.kitItems
          .filter((k) => k.locationId === l.id)
          .map((k) => ({ productId: k.productId, targetQty: k.targetQty })),
      })),
  };
}

/**
 * Alertes recalculées sur ce poste à la date du jour (fuseau du cabinet), lots devenus périmés
 * depuis l'instantané compris. Triées de la plus grave à la moins grave.
 */
export function computeLocalAlerts(s: OfflineSnapshot, now: Date): DesiredAlert[] {
  const alerts = computeAlerts(toAlertSnapshot(s), localDate(now, s.timezone), {
    expiryTiers: s.expiryTiers,
    defaultKitPeriodDays: s.kitDefaults.defaultKitPeriodDays,
    timezone: s.timezone,
  });
  return alerts.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.dedupKey.localeCompare(b.dedupKey),
  );
}

/** Minuscules sans accents, comme la recherche serveur. */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

export interface LotStock {
  lotId: number;
  lotNumber: string;
  expiryDate: string | null;
  expired: boolean;
  locations: { locationId: number; locationName: string; quantity: number }[];
  quantity: number;
}

export interface ProductSummary {
  product: Product;
  /** Quantité utilisable (lots non périmés). */
  usableQuantity: number;
  expiredQuantity: number;
  /** Plus proche péremption parmi les lots non périmés en stock. */
  nextExpiry: string | null;
  state: 'RUPTURE' | 'STOCK_BAS' | 'OK';
  lots: LotStock[];
}

export interface LocalLookup {
  search(query: string): Product[];
  /** Produit correspondant à une lecture brute de douchette/caméra, ou `null`. */
  findByScan(raw: string): Product | null;
  summary(productId: number): ProductSummary | null;
  summaries(): ProductSummary[];
}

export function createLocalLookup(s: OfflineSnapshot, now: Date): LocalLookup {
  const today = localDate(now, s.timezone);
  const byId = new Map(s.products.map((p) => [p.id, p]));
  const names = new Map(s.locations.map((l) => [l.id, l.name]));
  const byCode = new Map(s.barcodes.map((b) => [b.normalized, b.productId]));
  const lines = new Map<number, { locationId: number; quantity: number }[]>();
  for (const l of s.stockLines) {
    const list = lines.get(l.lotId) ?? [];
    list.push({ locationId: l.locationId, quantity: l.quantity });
    lines.set(l.lotId, list);
  }
  const lotsByProduct = new Map<number, LotStock[]>();
  for (const lot of s.lots) {
    const locs = (lines.get(lot.id) ?? []).map((x) => ({
      locationId: x.locationId,
      locationName: names.get(x.locationId) ?? '',
      quantity: x.quantity,
    }));
    if (locs.length === 0) continue;
    const entry: LotStock = {
      lotId: lot.id,
      lotNumber: lot.lotNumber,
      expiryDate: lot.expiryDate,
      expired: lot.expiryDate !== null && lot.expiryDate < today,
      locations: locs,
      quantity: locs.reduce((n, x) => n + x.quantity, 0),
    };
    const list = lotsByProduct.get(lot.productId) ?? [];
    list.push(entry);
    lotsByProduct.set(lot.productId, list);
  }
  const folded = s.products.map((p) => ({ p, key: foldText(`${p.name} ${p.categoryName}`) }));

  const summary = (productId: number): ProductSummary | null => {
    const product = byId.get(productId);
    if (!product) return null;
    const lots = [...(lotsByProduct.get(productId) ?? [])].sort((a, b) =>
      (a.expiryDate ?? '9999').localeCompare(b.expiryDate ?? '9999'),
    );
    const usable = lots.filter((l) => !l.expired);
    const usableQuantity = usable.reduce((n, l) => n + l.quantity, 0);
    const expiredQuantity = lots.filter((l) => l.expired).reduce((n, l) => n + l.quantity, 0);
    const state =
      usableQuantity === 0
        ? 'RUPTURE'
        : usableQuantity <= product.lowThreshold
          ? 'STOCK_BAS'
          : 'OK';
    return {
      product,
      usableQuantity,
      expiredQuantity,
      nextExpiry: usable.find((l) => l.expiryDate !== null)?.expiryDate ?? null,
      state,
      lots,
    };
  };

  return {
    search(query) {
      const q = foldText(query);
      if (q === '') return [];
      return folded.filter((f) => f.key.includes(q)).map((f) => f.p);
    },
    findByScan(raw) {
      const r = parseBarcode(raw);
      if (!r.ok) return null;
      const code =
        r.parsed.gtin14 ??
        (r.parsed.internalValue !== undefined ? `INT:${r.parsed.internalValue}` : null);
      const id = code ? byCode.get(code) : undefined;
      return id === undefined ? null : (byId.get(id) ?? null);
    },
    summary,
    summaries: () =>
      s.products.flatMap((p) => {
        const x = summary(p.id);
        return x ? [x] : [];
      }),
  };
}
