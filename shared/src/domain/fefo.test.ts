import { describe, expect, it } from 'vitest';
import {
  allocateFefo,
  compareFefo,
  fefoCandidates,
  isExpired,
  isFefoOverride,
  type FefoLot,
} from './fefo.js';

const TODAY = '2026-11-27';
let nextId = 1;
function lot(
  expiryDate: string | null,
  quantity: number,
  firstReceivedAt = '2026-01-01T08:00:00.000Z',
  lotId = nextId++,
): FefoLot {
  return { lotId, lotNumber: `L${lotId}`, expiryDate, firstReceivedAt, quantity };
}
const ids = (lots: FefoLot[]): number[] => lots.map((l) => l.lotId);

describe('FEFO — 6 scénarios d’ordre (EF-36)', () => {
  it('1. péremption la plus proche d’abord (10/2026 avant 03/2027, EF-33)', () => {
    const late = lot('2027-03-31', 5, undefined, 1);
    const early = lot('2026-12-31', 5, undefined, 2);
    const r = allocateFefo([late, early], 1, TODAY);
    expect(r.allocation).toEqual([
      { lotId: 2, lotNumber: 'L2', expiryDate: '2026-12-31', quantity: 1 },
    ]);
  });

  it('2. à date égale, entrée la plus ancienne d’abord', () => {
    const recent = lot('2027-01-31', 5, '2026-10-01T08:00:00.000Z', 10);
    const old = lot('2027-01-31', 5, '2026-02-01T08:00:00.000Z', 11);
    expect(ids(fefoCandidates([recent, old], TODAY))).toEqual([11, 10]);
  });

  it('3. lots sans date en dernier', () => {
    const noDate = lot(null, 5, '2020-01-01T00:00:00.000Z', 20);
    const dated = lot('2030-01-01', 5, '2026-01-01T00:00:00.000Z', 21);
    expect(ids(fefoCandidates([noDate, dated], TODAY))).toEqual([21, 20]);
  });

  it('4. lots périmés exclus de la sélection automatique (périmé dès J+1)', () => {
    const expired = lot('2026-11-26', 5, undefined, 30);
    const today = lot('2026-11-27', 5, undefined, 31);
    const r = allocateFefo([expired, today], 3, TODAY);
    expect(r.available).toBe(5);
    expect(ids(fefoCandidates([expired, today], TODAY))).toEqual([31]);
    expect(isExpired('2026-11-27', TODAY)).toBe(false);
    expect(isExpired('2026-11-26', TODAY)).toBe(true);
    expect(isExpired(null, TODAY)).toBe(false);
  });

  it('5. sortie répartie sur plusieurs lots dans l’ordre FEFO', () => {
    const a = lot('2026-12-01', 2, undefined, 40);
    const b = lot('2027-06-01', 10, undefined, 41);
    const c = lot(null, 10, undefined, 42);
    const r = allocateFefo([c, b, a], 7, TODAY);
    expect(r.allocation.map((x) => [x.lotId, x.quantity])).toEqual([
      [40, 2],
      [41, 5],
    ]);
    expect(r.shortfall).toBe(0);
    expect(r.available).toBe(22);
  });

  it('6. stock insuffisant : allocation partielle et manque signalé ; lots vides ignorés', () => {
    const empty = lot('2026-12-01', 0, undefined, 50);
    const a = lot('2027-01-01', 3, undefined, 51);
    const r = allocateFefo([empty, a], 5, TODAY);
    expect(r.available).toBe(3);
    expect(r.shortfall).toBe(2);
    expect(r.allocation.map((x) => x.lotId)).toEqual([51]);
  });
});

describe('FEFO — compléments', () => {
  it('mode « expired » : seuls les lots périmés, plus ancienne date d’abord', () => {
    const e1 = lot('2026-10-01', 1, undefined, 60);
    const e2 = lot('2026-09-01', 1, undefined, 61);
    const ok = lot('2027-01-01', 1, undefined, 62);
    expect(ids(fefoCandidates([e1, e2, ok], TODAY, 'expired'))).toEqual([61, 60]);
  });

  it('ordre total : même date et même réception → identifiant', () => {
    const a = lot('2027-01-01', 1, '2026-01-01T00:00:00.000Z', 71);
    const b = lot('2027-01-01', 1, '2026-01-01T00:00:00.000Z', 70);
    expect(compareFefo(a, b)).toBeGreaterThan(0);
    expect(compareFefo(a, a)).toBe(0);
  });

  it('refuse une quantité non entière ou nulle', () => {
    expect(() => allocateFefo([], 0, TODAY)).toThrow(RangeError);
    expect(() => allocateFefo([], 1.5, TODAY)).toThrow(RangeError);
  });

  it('dérogation FEFO : lot plus tardif = dérogation, même date ou lot FEFO = non', () => {
    const first = lot('2026-12-01', 1, '2026-01-01T00:00:00.000Z', 80);
    const sameDate = lot('2026-12-01', 1, '2026-05-01T00:00:00.000Z', 81);
    const later = lot('2027-12-01', 1, undefined, 82);
    const noDate = lot(null, 1, undefined, 83);
    const lots = [first, sameDate, later, noDate];
    expect(isFefoOverride(lots, 80, TODAY)).toBe(false);
    expect(isFefoOverride(lots, 81, TODAY)).toBe(false);
    expect(isFefoOverride(lots, 82, TODAY)).toBe(true);
    expect(isFefoOverride(lots, 83, TODAY)).toBe(true);
    expect(isFefoOverride([noDate, lot(null, 1, undefined, 84)], 84, TODAY)).toBe(false);
    expect(isFefoOverride([], 1, TODAY)).toBe(false);
  });
});
