import { describe, expect, it } from 'vitest';
import {
  addDays,
  applicableTier,
  compareGravity,
  computeAlerts,
  daysBetween,
  isoWeekday,
  localDate,
  localTimeOfDay,
  tierSeverity,
  type AlertProduct,
  type AlertSettings,
  type AlertSnapshot,
  type AlertStockLine,
} from './alert-rules.js';

const TODAY = '2026-11-27';
const SETTINGS: AlertSettings = {
  expiryTiers: [90, 30, 7],
  defaultKitPeriodDays: 30,
  timezone: 'Europe/Paris',
};

function product(p: Partial<AlertProduct> & { id: number }): AlertProduct {
  return {
    name: `Produit ${p.id}`,
    lowThreshold: 0,
    hadStock: false,
    sample: false,
    archived: false,
    ...p,
  };
}

function line(l: Partial<AlertStockLine> & { productId: number; lotId: number }): AlertStockLine {
  return { lotNumber: `L${l.lotId}`, expiryDate: null, locationId: 1, quantity: 1, ...l };
}

function snap(s: Partial<AlertSnapshot>): AlertSnapshot {
  return { products: [], stock: [], kits: [], ...s };
}

function types(snapshot: AlertSnapshot, today = TODAY, settings = SETTINGS) {
  return computeAlerts(snapshot, today, settings).map((a) => `${a.type}:${a.severity}`);
}

describe('dates', () => {
  it('jour local au fuseau du cabinet (UTC le soir = lendemain à Paris)', () => {
    expect(localDate(new Date('2026-11-27T23:30:00Z'), 'Europe/Paris')).toBe('2026-11-28');
    expect(localDate(new Date('2026-11-27T23:30:00Z'), 'UTC')).toBe('2026-11-27');
    expect(localDate(new Date('2026-11-28T03:00:00Z'), 'America/New_York')).toBe('2026-11-27');
    expect(localTimeOfDay(new Date('2026-11-27T06:30:00Z'), 'Europe/Paris')).toBe('07:30');
  });

  it('écarts en jours insensibles au changement d’heure (DST)', () => {
    // Passage à l'heure d'été le 29/03/2026 et à l'heure d'hiver le 25/10/2026.
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-11-27', '2026-11-20')).toBe(-7);
    // Juste après minuit local (heure d'été), jour local correct.
    expect(localDate(new Date('2026-06-30T22:05:00Z'), 'Europe/Paris')).toBe('2026-07-01');
  });

  it('jour de la semaine ISO', () => {
    expect(isoWeekday('2026-11-30')).toBe(1); // lundi
    expect(isoWeekday('2026-11-29')).toBe(7); // dimanche
  });

  it('palier applicable = plus petit palier couvrant', () => {
    expect(applicableTier(91, [90, 30, 7])).toBeNull();
    expect(applicableTier(90, [90, 30, 7])).toBe(90);
    expect(applicableTier(31, [90, 30, 7])).toBe(90);
    expect(applicableTier(30, [90, 30, 7])).toBe(30);
    expect(applicableTier(8, [90, 30, 7])).toBe(30);
    expect(applicableTier(7, [90, 30, 7])).toBe(7);
    expect(applicableTier(0, [90, 30, 7])).toBe(7);
    expect(tierSeverity(90)).toBe('info');
    expect(tierSeverity(30)).toBe('warning');
    expect(tierSeverity(7)).toBe('critical');
  });
});

describe('RUPTURE et STOCK_BAS', () => {
  it('rupture si Q = 0 et seuil > 0', () => {
    expect(types(snap({ products: [product({ id: 1, lowThreshold: 5 })] }))).toEqual([
      'RUPTURE:critical',
    ]);
  });

  it('rupture si Q = 0 après avoir eu du stock, même sans seuil', () => {
    expect(types(snap({ products: [product({ id: 1, hadStock: true })] }))).toEqual([
      'RUPTURE:critical',
    ]);
  });

  it('aucune alerte pour un produit sans seuil jamais approvisionné', () => {
    expect(types(snap({ products: [product({ id: 1 })] }))).toEqual([]);
  });

  it('stock bas si 0 < Q ≤ seuil, rien au-dessus', () => {
    const p = product({ id: 1, lowThreshold: 5, hadStock: true });
    expect(
      types(snap({ products: [p], stock: [line({ productId: 1, lotId: 1, quantity: 5 })] })),
    ).toEqual(['STOCK_BAS:warning']);
    expect(
      types(snap({ products: [p], stock: [line({ productId: 1, lotId: 1, quantity: 6 })] })),
    ).toEqual([]);
  });

  it('Q cumule tous les emplacements et exclut les lots périmés', () => {
    const p = product({ id: 1, lowThreshold: 5, hadStock: true });
    const stock = [
      line({ productId: 1, lotId: 1, locationId: 1, quantity: 3 }),
      line({ productId: 1, lotId: 1, locationId: 2, quantity: 3 }),
    ];
    expect(types(snap({ products: [p], stock }))).toEqual([]);
    const expiredOnly = [line({ productId: 1, lotId: 2, expiryDate: '2026-11-26', quantity: 50 })];
    expect(types(snap({ products: [p], stock: expiredOnly }))).toEqual([
      'RUPTURE:critical',
      'PERIME:critical',
    ]);
  });

  it('échantillons et produits archivés exclus', () => {
    const products = [
      product({ id: 1, lowThreshold: 5, sample: true }),
      product({ id: 2, lowThreshold: 5, archived: true }),
    ];
    const stock = [line({ productId: 2, lotId: 9, expiryDate: '2026-01-01' })];
    expect(types(snap({ products, stock }))).toEqual([]);
  });

  it('un échantillon garde ses alertes de péremption', () => {
    const products = [product({ id: 1, sample: true })];
    const stock = [line({ productId: 1, lotId: 1, expiryDate: '2026-11-26' })];
    expect(types(snap({ products, stock }))).toEqual(['PERIME:critical']);
  });
});

describe('PERIME et PEREMPTION_PROCHE', () => {
  const p = product({ id: 1 });
  const at = (expiryDate: string | null, quantity = 2) =>
    computeAlerts(
      snap({ products: [p], stock: [line({ productId: 1, lotId: 7, expiryDate, quantity })] }),
      TODAY,
      SETTINGS,
    );

  it('périmé à partir du lendemain de la date', () => {
    const [a] = at('2026-11-26');
    expect(a).toMatchObject({ type: 'PERIME', severity: 'critical', dedupKey: 'PERIME|lot:7' });
    expect(a?.details).toMatchObject({ daysOverdue: 1, quantity: 2, lotNumber: 'L7' });
  });

  it('J = date de péremption : expire aujourd’hui, palier le plus bas, critique', () => {
    const [a] = at(TODAY);
    expect(a).toMatchObject({ type: 'PEREMPTION_PROCHE', tierDays: 7, severity: 'critical' });
    expect(a?.details.daysLeft).toBe(0);
  });

  it.each([
    [addDays(TODAY, 91), null, null],
    [addDays(TODAY, 90), 90, 'info'],
    [addDays(TODAY, 31), 90, 'info'],
    [addDays(TODAY, 30), 30, 'warning'],
    [addDays(TODAY, 8), 30, 'warning'],
    [addDays(TODAY, 7), 7, 'critical'],
    [addDays(TODAY, 1), 7, 'critical'],
  ])('péremption le %s → palier %s (%s)', (expiry, tier, severity) => {
    const alerts = at(expiry);
    if (tier === null) expect(alerts).toEqual([]);
    else expect(alerts[0]).toMatchObject({ type: 'PEREMPTION_PROCHE', tierDays: tier, severity });
  });

  it('lot sans date : jamais d’alerte de péremption', () => {
    expect(at(null)).toEqual([]);
  });

  it('lot à quantité nulle ignoré', () => {
    expect(at('2026-01-01', 0)).toEqual([]);
  });

  it('une alerte par lot, quantités cumulées sur les emplacements', () => {
    const alerts = computeAlerts(
      snap({
        products: [p],
        stock: [
          line({ productId: 1, lotId: 7, locationId: 1, expiryDate: '2026-12-01', quantity: 2 }),
          line({ productId: 1, lotId: 7, locationId: 2, expiryDate: '2026-12-01', quantity: 3 }),
        ],
      }),
      TODAY,
      SETTINGS,
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.details.quantity).toBe(5);
  });

  it('paliers configurables (60/15/3) changent immédiatement les alertes (EF-72)', () => {
    const custom = { ...SETTINGS, expiryTiers: [60, 15, 3] };
    const s = snap({
      products: [p],
      stock: [line({ productId: 1, lotId: 7, expiryDate: addDays(TODAY, 70) })],
    });
    expect(types(s, TODAY, custom)).toEqual([]);
    expect(types(s, TODAY, SETTINGS)).toEqual(['PEREMPTION_PROCHE:info']);
    const s2 = snap({
      products: [p],
      stock: [line({ productId: 1, lotId: 7, expiryDate: addDays(TODAY, 3) })],
    });
    expect(computeAlerts(s2, TODAY, custom)[0]).toMatchObject({
      tierDays: 3,
      severity: 'critical',
    });
  });

  it('un seul palier', () => {
    const single = { ...SETTINGS, expiryTiers: [45] };
    expect(
      computeAlerts(
        snap({
          products: [p],
          stock: [line({ productId: 1, lotId: 7, expiryDate: addDays(TODAY, 40) })],
        }),
        TODAY,
        single,
      )[0],
    ).toMatchObject({ tierDays: 45, severity: 'info' });
  });
});

describe('Trousses', () => {
  const kit = {
    locationId: 10,
    name: 'Trousse urgence',
    checkPeriodDays: null,
    lastCheckedAt: '2026-11-01T09:00:00.000Z',
    items: [] as { productId: number; targetQty: number }[],
  };

  it('contrôle en retard si J − dernier contrôle > périodicité', () => {
    const late = { ...kit, lastCheckedAt: '2026-10-27T09:00:00.000Z' }; // 31 j
    const onTime = { ...kit, lastCheckedAt: '2026-10-28T09:00:00.000Z' }; // 30 j
    expect(types(snap({ kits: [late] }))).toEqual(['CONTROLE_TROUSSE_RETARD:warning']);
    expect(types(snap({ kits: [onTime] }))).toEqual([]);
  });

  it('jamais contrôlée = en retard', () => {
    const [a] = computeAlerts(snap({ kits: [{ ...kit, lastCheckedAt: null }] }), TODAY, SETTINGS);
    expect(a).toMatchObject({ type: 'CONTROLE_TROUSSE_RETARD', locationId: 10, productId: null });
  });

  it('périodicité propre de la trousse prioritaire sur le défaut', () => {
    const weekly = { ...kit, checkPeriodDays: 7, lastCheckedAt: '2026-11-19T09:00:00.000Z' };
    expect(types(snap({ kits: [weekly] }))).toEqual(['CONTROLE_TROUSSE_RETARD:warning']);
  });

  it('date du contrôle convertie au jour local (contrôle à 00:30 heure de Paris)', () => {
    // 2026-10-27T23:30Z = 28/10 00:30 à Paris → 30 jours, pas de retard.
    const k = { ...kit, lastCheckedAt: '2026-10-27T23:30:00.000Z' };
    expect(types(snap({ kits: [k] }))).toEqual([]);
  });

  it('trousse incomplète : présent < cible ; lot périmé dans la trousse = critique', () => {
    const products = [product({ id: 1 }), product({ id: 2 }), product({ id: 3 })];
    const k = {
      ...kit,
      items: [
        { productId: 1, targetQty: 2 },
        { productId: 2, targetQty: 1 },
      ],
    };
    const stock = [
      line({ productId: 1, lotId: 1, locationId: 10, quantity: 1 }),
      line({ productId: 2, lotId: 2, locationId: 10, quantity: 1 }),
      line({ productId: 3, lotId: 3, locationId: 10, quantity: 1, expiryDate: '2026-11-01' }),
    ];
    const alerts = computeAlerts(snap({ products, stock, kits: [k] }), TODAY, SETTINGS).filter(
      (a) => a.type === 'TROUSSE_INCOMPLETE',
    );
    expect(alerts.map((a) => [a.dedupKey, a.severity])).toEqual([
      ['TROUSSE_INCOMPLETE|loc:10|p:1', 'warning'],
      ['TROUSSE_INCOMPLETE|loc:10|p:3', 'critical'],
    ]);
  });
});

describe('gravité', () => {
  it('compare gravité puis palier', () => {
    expect(
      compareGravity({ severity: 'info', tierDays: 90 }, { severity: 'warning', tierDays: 30 }),
    ).toBeGreaterThan(0);
    expect(
      compareGravity({ severity: 'warning', tierDays: 30 }, { severity: 'info', tierDays: 90 }),
    ).toBeLessThan(0);
    expect(
      compareGravity({ severity: 'warning', tierDays: 30 }, { severity: 'warning', tierDays: 15 }),
    ).toBeGreaterThan(0);
    expect(
      compareGravity(
        { severity: 'critical', tierDays: null },
        { severity: 'critical', tierDays: null },
      ),
    ).toBe(0);
  });
});
