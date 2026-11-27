import { describe, expect, it } from 'vitest';
import { FIXTURES, REF_YEAR } from './fixtures/codes.js';
import {
  fixAzertyDigits,
  gs1DateToIso,
  parseBarcode,
  parseBarcodeAt,
  resolveYear,
  stripTerminators,
} from './index.js';

/** Simule un clavier AZERTY mal mappé : chiffres émis comme `&é"'(-è_çà`. */
const TO_AZERTY: Record<string, string> = {
  '1': '&',
  '2': 'é',
  '3': '"',
  '4': "'",
  '5': '(',
  '6': '-',
  '7': 'è',
  '8': '_',
  '9': 'ç',
  '0': 'à',
};
const azerty = (s: string): string => [...s].map((c) => TO_AZERTY[c] ?? c).join('');

describe('jeu de codes (≥ 20)', () => {
  it('contient au moins 20 codes', () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(20);
  });

  for (const f of FIXTURES) {
    it(f.name, () => {
      const r = parseBarcodeAt(f.raw, REF_YEAR);
      if (f.reason) {
        expect(r).toEqual({ ok: false, error: 'INVALID_BARCODE', reason: f.reason });
      } else {
        expect(r).toEqual({ ok: true, parsed: f.parsed, warnings: f.warnings ?? [] });
      }
    });
  }
});

describe('EF-23', () => {
  it('exemple corrigé : GTIN, péremption 30/06/2026, lot AB12', () => {
    const r = parseBarcode('01034009123456761726063010AB12');
    expect(r.ok && r.parsed).toEqual({
      kind: 'GS1',
      gtin14: '03400912345676',
      expiry: '2026-06-30',
      lot: 'AB12',
    });
  });

  it('exemple d’origine (clé 8 au lieu de 6) refusé', () => {
    const r = parseBarcode('01034009123456781726063010AB12');
    expect(r).toEqual({ ok: false, error: 'INVALID_BARCODE', reason: 'BAD_CHECK_DIGIT' });
  });
});

describe('clavier AZERTY mal mappé', () => {
  it('EAN-13', () => {
    const r = parseBarcode(azerty('4006381333931'));
    expect(r.ok && r.parsed.gtin14).toBe('04006381333931');
  });

  it('EAN-8 et UPC-A', () => {
    const a = parseBarcode(azerty('96385074'));
    expect(a.ok && a.parsed.gtin14).toBe('00000096385074');
    const b = parseBarcode(azerty('036000291452'));
    expect(b.ok && b.parsed.gtin14).toBe('00036000291452');
  });

  it('GS1 avec lot alphabétique (chiffres du lot et de la date décalés)', () => {
    const r = parseBarcodeAt(azerty('01034009123456761726063010') + 'AB' + azerty('12'), 2026);
    expect(r.ok && r.parsed).toEqual({
      kind: 'GS1',
      gtin14: '03400912345676',
      expiry: '2026-06-30',
      lot: 'AB12',
    });
  });

  it('une mauvaise clé reste refusée après correction', () => {
    expect(parseBarcode(azerty('4006381333932'))).toMatchObject({ ok: false });
  });

  it('ne dénature pas un code interne légitime', () => {
    const r = parseBarcode('GANTS-M');
    expect(r.ok && r.parsed).toEqual({ kind: 'INTERNAL', internalValue: 'GANTS-M' });
    const r2 = parseBarcode('12-34');
    expect(r2.ok && r2.parsed).toEqual({ kind: 'INTERNAL', internalValue: '12-34' });
  });

  it('fixAzertyDigits', () => {
    expect(fixAzertyDigits('&é"\'(-è_çà')).toBe('1234567890');
    expect(fixAzertyDigits('AB')).toBe('AB');
  });
});

describe('dates GS1', () => {
  it('dernier jour du mois, bissextile, siècles', () => {
    expect(gs1DateToIso('240200', 2026)).toBe('2024-02-29');
    expect(gs1DateToIso('230200', 2026)).toBe('2023-02-28');
    expect(gs1DateToIso('261100', 2026)).toBe('2026-11-30');
    expect(gs1DateToIso('260431', 2026)).toBeNull();
    expect(gs1DateToIso('26AB01', 2026)).toBeNull();
    expect(resolveYear(76, 2026)).toBe(2076);
    expect(resolveYear(77, 2026)).toBe(1977);
    expect(resolveYear(77, 2026)).toBe(1977);
    expect(resolveYear(0, 2099)).toBe(2100);
  });
});

describe('robustesse', () => {
  it('retire les terminateurs', () => {
    expect(stripTerminators('abc\r\n')).toBe('abc');
  });

  it('ne lève jamais d’exception sur des entrées hostiles', () => {
    const inputs = [
      '(',
      '()',
      '(01)',
      '(01)(',
      '(9999)x',
      ']d2',
      ']d2\x1D',
      '01',
      '\x1D01',
      '0'.repeat(256),
      '(01)' + '9'.repeat(200),
      '\x1D'.repeat(50) + '10',
      '10' + 'A'.repeat(250),
      'é'.repeat(100),
      '"; DROP TABLE products;--',
    ];
    for (const raw of inputs) {
      expect(() => parseBarcode(raw)).not.toThrow();
    }
    expect(parseBarcode('(01)')).toMatchObject({ ok: false });
  });

  it('GS en tête ignoré, doublon d’AI refusé', () => {
    const r = parseBarcode('\x1D010340091234567617260630');
    expect(r.ok && r.parsed.expiry).toBe('2026-06-30');
    expect(parseBarcode('(01)03400912345676(10)A(10)B')).toMatchObject({
      ok: false,
      reason: 'MALFORMED_GS1',
    });
  });
});
