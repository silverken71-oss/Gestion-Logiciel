import { describe, expect, it } from 'vitest';
import {
  computeOrderSuggestions,
  orderReasons,
  roundUpToPack,
  suggestedQuantity,
  type OrderProductInput,
} from './order-suggestions.js';

function product(p: Partial<OrderProductInput> & { productId: number }): OrderProductInput {
  return {
    productName: `Produit ${p.productId}`,
    stockUnit: 'unité',
    packSize: 1,
    lowThreshold: 5,
    targetQty: 20,
    supplier: null,
    sample: false,
    archived: false,
    hadStock: true,
    totalQty: 10,
    kitMissingQty: 0,
    ...p,
  };
}

describe('suggestions de commande', () => {
  it('arrondit au conditionnement supérieur (EF-81)', () => {
    expect(roundUpToPack(17, 10)).toBe(20);
    expect(roundUpToPack(20, 10)).toBe(20);
    expect(roundUpToPack(0, 10)).toBe(0);
    expect(roundUpToPack(3, 0)).toBe(3);
  });

  it('cible − stock pour un produit sous seuil (EF-15)', () => {
    const p = product({ productId: 1, totalQty: 3, packSize: 10 });
    expect(orderReasons(p)).toEqual(['STOCK_BAS']);
    expect(suggestedQuantity(p)).toBe(20); // 17 → 20
  });

  it('rupture si stock nul et seuil > 0 ou déjà eu du stock', () => {
    expect(orderReasons(product({ productId: 1, totalQty: 0 }))).toEqual(['RUPTURE']);
    expect(orderReasons(product({ productId: 1, totalQty: 0, lowThreshold: 0 }))).toEqual([
      'RUPTURE',
    ]);
    expect(
      orderReasons(product({ productId: 1, totalQty: 0, lowThreshold: 0, hadStock: false })),
    ).toEqual([]);
  });

  it('cible nulle : au moins un conditionnement', () => {
    expect(
      suggestedQuantity(product({ productId: 1, totalQty: 0, targetQty: 0, packSize: 6 })),
    ).toBe(6);
  });

  it('au-dessus du seuil : rien à commander', () => {
    expect(orderReasons(product({ productId: 1, totalQty: 6 }))).toEqual([]);
  });

  it('échantillons et produits archivés exclus (EF-67)', () => {
    expect(
      orderReasons(product({ productId: 1, totalQty: 0, sample: true, kitMissingQty: 2 })),
    ).toEqual([]);
    expect(orderReasons(product({ productId: 1, totalQty: 0, archived: true }))).toEqual([]);
  });

  it('manque en trousse : ajouté même si le stock global suffit (EF-62)', () => {
    const p = product({ productId: 1, totalQty: 50, kitMissingQty: 2, packSize: 5 });
    expect(orderReasons(p)).toEqual(['TROUSSE_INCOMPLETE']);
    expect(suggestedQuantity(p)).toBe(5);
    const both = product({ productId: 2, totalQty: 2, kitMissingQty: 1 });
    expect(orderReasons(both)).toEqual(['STOCK_BAS', 'TROUSSE_INCOMPLETE']);
    expect(suggestedQuantity(both)).toBe(18);
  });

  it('groupe par fournisseur (alphabétique, sans fournisseur en dernier), produits triés par nom', () => {
    const groups = computeOrderSuggestions([
      product({ productId: 1, productName: 'Zinc', supplier: 'Beta', totalQty: 0 }),
      product({ productId: 2, productName: 'Aspirine', supplier: null, totalQty: 0 }),
      product({ productId: 3, productName: 'Éosine', supplier: 'alpha', totalQty: 1 }),
      product({ productId: 4, productName: 'Coton', supplier: 'beta ', totalQty: 1 }),
      product({ productId: 5, productName: 'OK', supplier: 'Alpha', totalQty: 100 }),
      product({ productId: 6, productName: 'Blanc', supplier: '  ', totalQty: 0 }),
    ]);
    expect(groups.map((g) => g.supplier)).toEqual(['alpha', 'Beta', null]);
    expect(groups[1]!.lines.map((l) => l.productName)).toEqual(['Coton', 'Zinc']);
    expect(groups[2]!.lines.map((l) => l.productName)).toEqual(['Aspirine', 'Blanc']);
    expect(computeOrderSuggestions([])).toEqual([]);
  });
});
