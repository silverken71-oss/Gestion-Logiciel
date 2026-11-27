/**
 * Liste à commander (EF-15, EF-62, EF-67, EF-81). Code pur, sans E/S.
 *
 * Un produit actif, non échantillon, figure dans la liste si :
 * - `RUPTURE` : stock utilisable `Q = 0` et (seuil bas > 0 ou le produit a déjà eu du stock) ;
 * - `STOCK_BAS` : `0 < Q ≤ seuil bas` ;
 * - `TROUSSE_INCOMPLETE` : il manque au moins une unité dans une trousse (présent non périmé < cible).
 *
 * `Q` exclut les lots périmés (§5.1 des besoins). Quantité suggérée :
 * `besoin = max(cible − Q, manque en trousses)` ; si `besoin ≤ 0` (ex. cible 0), un conditionnement ;
 * arrondie au conditionnement supérieur (`packSize`).
 * Groupement par fournisseur (ordre alphabétique, « sans fournisseur » en dernier), produits triés par nom.
 */

export type OrderReason = 'STOCK_BAS' | 'RUPTURE' | 'TROUSSE_INCOMPLETE';

export interface OrderProductInput {
  productId: number;
  productName: string;
  stockUnit: string;
  packSize: number;
  lowThreshold: number;
  targetQty: number;
  supplier: string | null;
  sample: boolean;
  archived: boolean;
  hadStock: boolean;
  /** Stock total utilisable (lots non périmés, tous emplacements). */
  totalQty: number;
  /** Quantité manquante dans les trousses (somme sur toutes les trousses). */
  kitMissingQty: number;
}

export interface OrderLine {
  productId: number;
  productName: string;
  stockUnit: string;
  packSize: number;
  totalQty: number;
  lowThreshold: number;
  targetQty: number;
  suggestedQty: number;
  reasons: OrderReason[];
}

export interface OrderGroup {
  supplier: string | null;
  lines: OrderLine[];
}

/** Arrondit au conditionnement supérieur. */
export function roundUpToPack(quantity: number, packSize: number): number {
  const pack = Math.max(1, Math.trunc(packSize));
  if (quantity <= 0) return 0;
  return Math.ceil(quantity / pack) * pack;
}

/** Motifs de commande d'un produit (vide si rien à commander). */
export function orderReasons(p: OrderProductInput): OrderReason[] {
  if (p.archived || p.sample) return [];
  const reasons: OrderReason[] = [];
  if (p.totalQty === 0 && (p.lowThreshold > 0 || p.hadStock)) reasons.push('RUPTURE');
  else if (p.totalQty > 0 && p.totalQty <= p.lowThreshold) reasons.push('STOCK_BAS');
  if (p.kitMissingQty > 0) reasons.push('TROUSSE_INCOMPLETE');
  return reasons;
}

/** Quantité suggérée pour un produit à commander. */
export function suggestedQuantity(p: OrderProductInput): number {
  const need = Math.max(p.targetQty - p.totalQty, p.kitMissingQty);
  return need > 0 ? roundUpToPack(need, p.packSize) : roundUpToPack(1, p.packSize);
}

const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });

export function computeOrderSuggestions(products: readonly OrderProductInput[]): OrderGroup[] {
  const groups = new Map<string | null, OrderLine[]>();
  for (const p of products) {
    const reasons = orderReasons(p);
    if (reasons.length === 0) continue;
    const supplier = p.supplier?.trim() ? p.supplier.trim() : null;
    const key = supplier === null ? null : supplier;
    // Regroupement insensible à la casse : la première graphie rencontrée est conservée.
    let groupKey: string | null = key;
    if (key !== null) {
      for (const existing of groups.keys()) {
        if (existing !== null && collator.compare(existing, key) === 0) groupKey = existing;
      }
    }
    const lines = groups.get(groupKey) ?? [];
    lines.push({
      productId: p.productId,
      productName: p.productName,
      stockUnit: p.stockUnit,
      packSize: p.packSize,
      totalQty: p.totalQty,
      lowThreshold: p.lowThreshold,
      targetQty: p.targetQty,
      suggestedQty: suggestedQuantity(p),
      reasons,
    });
    groups.set(groupKey, lines);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => {
      if (a === b) return 0;
      if (a === null) return 1;
      if (b === null) return -1;
      return collator.compare(a, b);
    })
    .map(([supplier, lines]) => ({
      supplier,
      lines: lines.sort(
        (x, y) => collator.compare(x.productName, y.productName) || x.productId - y.productId,
      ),
    }));
}
