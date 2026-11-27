/**
 * FEFO — « premier périmé, premier sorti » (EF-33, EF-36). Code pur, sans E/S.
 *
 * Ordre de sélection :
 * 1. date de péremption croissante ; les lots SANS date passent en dernier ;
 * 2. à date égale, ordre d'entrée le plus ancien d'abord (`firstReceivedAt`) ;
 * 3. puis identifiant de lot croissant (ordre total, résultat déterministe).
 *
 * Un lot est valable jusqu'à la fin du jour indiqué (invariant 4.3-5) : il est périmé à partir de
 * `today > expiryDate`. Les lots périmés sont exclus de la sélection automatique ; ils ne sortent
 * qu'avec le motif « Périmé » (mode `expired`).
 */

export interface FefoLot {
  lotId: number;
  lotNumber: string;
  /** `YYYY-MM-DD` ou `null` (sans date). */
  expiryDate: string | null;
  /** Horodatage ISO de la première réception du lot. */
  firstReceivedAt: string;
  /** Quantité disponible à l'emplacement considéré (unité de stock). */
  quantity: number;
}

export interface FefoAllocationLine {
  lotId: number;
  lotNumber: string;
  expiryDate: string | null;
  quantity: number;
}

export interface FefoAllocation {
  /** Quantité totale disponible parmi les lots candidats. */
  available: number;
  /** Prélèvements, dans l'ordre FEFO ; couvre `min(demandé, available)`. */
  allocation: FefoAllocationLine[];
  /** Quantité demandée non couverte (0 si la demande est satisfaite). */
  shortfall: number;
}

/** `usable` : lots non périmés (cas général) ; `expired` : lots périmés uniquement (motif PERIME). */
export type FefoMode = 'usable' | 'expired';

/** Vrai si le lot est périmé à la date locale `today` (`YYYY-MM-DD`). */
export function isExpired(expiryDate: string | null, today: string): boolean {
  return expiryDate !== null && expiryDate < today;
}

/** Comparateur FEFO (voir l'en-tête). */
export function compareFefo(a: FefoLot, b: FefoLot): number {
  if (a.expiryDate !== b.expiryDate) {
    if (a.expiryDate === null) return 1;
    if (b.expiryDate === null) return -1;
    return a.expiryDate < b.expiryDate ? -1 : 1;
  }
  if (a.firstReceivedAt !== b.firstReceivedAt)
    return a.firstReceivedAt < b.firstReceivedAt ? -1 : 1;
  return a.lotId - b.lotId;
}

/** Lots candidats (quantité > 0, filtrés selon le mode), triés FEFO. */
export function fefoCandidates(
  lots: readonly FefoLot[],
  today: string,
  mode: FefoMode = 'usable',
): FefoLot[] {
  return lots
    .filter((l) => l.quantity > 0 && isExpired(l.expiryDate, today) === (mode === 'expired'))
    .sort(compareFefo);
}

/** Répartit `quantity` sur les lots candidats dans l'ordre FEFO (sortie multi-lots). */
export function allocateFefo(
  lots: readonly FefoLot[],
  quantity: number,
  today: string,
  mode: FefoMode = 'usable',
): FefoAllocation {
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new RangeError('La quantité demandée doit être un entier positif');
  }
  const candidates = fefoCandidates(lots, today, mode);
  const available = candidates.reduce((sum, l) => sum + l.quantity, 0);
  const allocation: FefoAllocationLine[] = [];
  let remaining = quantity;
  for (const lot of candidates) {
    if (remaining === 0) break;
    const take = Math.min(lot.quantity, remaining);
    allocation.push({
      lotId: lot.lotId,
      lotNumber: lot.lotNumber,
      expiryDate: lot.expiryDate,
      quantity: take,
    });
    remaining -= take;
  }
  return { available, allocation, shortfall: remaining };
}

/**
 * Le choix manuel d'un lot déroge-t-il au FEFO ? Vrai si un lot utilisable périme strictement
 * avant le lot choisi (un lot à même date n'est pas une dérogation : il est équivalent pour
 * l'utilisateur). Un lot sans date est « plus tard » que tout lot daté.
 */
export function isFefoOverride(
  lots: readonly FefoLot[],
  chosenLotId: number,
  today: string,
): boolean {
  const first = fefoCandidates(lots, today, 'usable')[0];
  const chosen = lots.find((l) => l.lotId === chosenLotId);
  if (!first || !chosen || first.lotId === chosenLotId) return false;
  if (first.expiryDate === null) return false;
  return chosen.expiryDate === null || first.expiryDate < chosen.expiryDate;
}
