import { describe, expect, it } from 'vitest';
import { gs1CheckDigit, isValidGtin, parseBarcode, toGtin14 } from './index.js';

describe('GTIN', () => {
  it('calcule la clé de contrôle', () => {
    expect(gs1CheckDigit('400638133393')).toBe(1);
    // Exemple EF-23 d'origine (03400912345678) : clé erronée, la bonne est 6 (corrigé dans docs/01-besoins.md).
    expect(gs1CheckDigit('0340091234567')).toBe(6);
    expect(isValidGtin('4006381333931')).toBe(true); // EAN-13 réel
    expect(isValidGtin('4006381333932')).toBe(false);
    expect(isValidGtin('96385074')).toBe(true); // EAN-8
    expect(isValidGtin('036000291452')).toBe(true); // UPC-A
  });

  it('normalise en GTIN-14', () => {
    expect(toGtin14('4006381333931')).toBe('04006381333931');
    expect(toGtin14('96385074')).toBe('00000096385074');
    expect(toGtin14('123')).toBeNull();
  });
});

describe('parseBarcode (interface figée, implémentation minimale)', () => {
  it('reconnaît un EAN-13 avec préfixe de symbologie', () => {
    const r = parseBarcode(']E04006381333931');
    expect(r).toEqual({
      ok: true,
      parsed: { kind: 'GTIN', gtin14: '04006381333931' },
      warnings: [],
    });
  });

  it('refuse une mauvaise clé', () => {
    expect(parseBarcode('4006381333932')).toEqual({
      ok: false,
      error: 'INVALID_BARCODE',
      reason: 'BAD_CHECK_DIGIT',
    });
  });

  it('accepte un code interne imprimable', () => {
    const r = parseBarcode('GANTS-M');
    expect(r.ok && r.parsed).toEqual({ kind: 'INTERNAL', internalValue: 'GANTS-M' });
  });

  it('ne plante jamais sur des entrées hostiles', () => {
    for (const raw of ['', ' ', '\u0000', 'é', 'x'.repeat(300), '\x1D\x1D']) {
      expect(parseBarcode(raw).ok).toBe(false);
    }
  });
});
