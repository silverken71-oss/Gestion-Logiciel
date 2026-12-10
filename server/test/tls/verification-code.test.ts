import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  matchesVerificationCode,
  normalizeVerificationCode,
  verificationCode,
} from '../../src/tls/verification-code.js';

const fp = (seed: string): string =>
  createHash('sha256').update(seed).digest('hex').toUpperCase().match(/../g)!.join(':');

describe('code de vérification du poste principal (RT3-03)', () => {
  it('4 groupes de 4 caractères base32 de Crockford, stable', () => {
    const code = verificationCode(fp('a'));
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    expect(verificationCode(fp('a'))).toBe(code);
    // Vecteur fixe : le serveur et l'application de bureau doivent calculer le même code.
    expect(verificationCode('00'.repeat(32))).toBe('Y3CB-446S-933M-28QJ');
  });

  it('dépend de toute l’empreinte (un seul octet modifié change le code)', () => {
    const base = fp('b');
    const last = base.slice(0, -2) + (base.endsWith('00') ? '01' : '00');
    const first = (base.startsWith('00') ? '01' : '00') + base.slice(2);
    expect(verificationCode(last)).not.toBe(verificationCode(base));
    expect(verificationCode(first)).not.toBe(verificationCode(base));
  });

  it('empreinte invalide : aucun code', () => {
    expect(verificationCode('AB:CD')).toBeNull();
    expect(verificationCode('zz'.repeat(32))).toBeNull();
  });

  it('saisie tolérante (minuscules, espaces, O/0, I/L/1) mais exacte', () => {
    const f = fp('c');
    const code = verificationCode(f)!;
    expect(matchesVerificationCode(f, code)).toBe(true);
    expect(matchesVerificationCode(f, ` ${code.toLowerCase().replace(/-/g, ' ')} `)).toBe(true);
    expect(normalizeVerificationCode('abcd-efgh-jkmn-pqrs')).toBe('ABCDEFGHJKMNPQRS');
    expect(normalizeVerificationCode('OIL0-0000-0000-0000')).toBe('0110000000000000');
    expect(normalizeVerificationCode('ABC')).toBeNull();
    expect(normalizeVerificationCode('UUUU-UUUU-UUUU-UUUU')).toBeNull();
    const wrong = code.slice(0, -1) + (code.endsWith('0') ? '1' : '0');
    expect(matchesVerificationCode(f, wrong)).toBe(false);
    expect(matchesVerificationCode(fp('d'), code)).toBe(false);
    expect(matchesVerificationCode(f, '')).toBe(false);
  });
});
