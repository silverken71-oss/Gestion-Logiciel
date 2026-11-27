import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCRYPT_PARAMS,
  parseHash,
  PasswordHasher,
  UNUSABLE_PASSWORD_HASH,
} from '../../src/crypto/password.js';
import { AppError } from '../../src/errors.js';
import {
  fold,
  passwordPolicyViolation,
  loadCommonPasswords,
} from '../../src/modules/auth/password-policy.js';

const fast = { params: { ln: 10, r: 8, p: 1 } };

describe('password.ts (scrypt)', () => {
  it('paramètres de production : N=2^17, r=8, p=1, format versionné', async () => {
    expect(DEFAULT_SCRYPT_PARAMS).toEqual({ ln: 17, r: 8, p: 1 });
    const h = new PasswordHasher();
    const hash = await h.hash('un mot de passe solide');
    expect(hash).toMatch(/^\$scrypt\$v=1\$ln=17,r=8,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    expect(await h.verify('un mot de passe solide', hash)).toEqual({
      ok: true,
      needsRehash: false,
    });
  }, 20_000);

  it('sel aléatoire, vérification, mot de passe faux', async () => {
    const h = new PasswordHasher(fast);
    const a = await h.hash('secret identique');
    const b = await h.hash('secret identique');
    expect(a).not.toBe(b);
    expect((await h.verify('secret identique', a)).ok).toBe(true);
    expect((await h.verify('secret Identique', a)).ok).toBe(false);
  });

  it('normalisation NFC : é composé = é décomposé', async () => {
    const h = new PasswordHasher(fast);
    const hash = await h.hash('café au lait chaud');
    expect((await h.verify('café au lait chaud', hash)).ok).toBe(true);
  });

  it('signale le ré-hachage si les paramètres stockés diffèrent', async () => {
    const old = await new PasswordHasher({ params: { ln: 11, r: 8, p: 1 } }).hash('ancien secret');
    expect(await new PasswordHasher(fast).verify('ancien secret', old)).toEqual({
      ok: true,
      needsRehash: true,
    });
  });

  it('hachage illisible ou altéré : échec après une dérivation factice', async () => {
    const h = new PasswordHasher(fast);
    await h.verifyDummy('amorce'); // calcule une fois le hachage factice
    for (const bad of [
      UNUSABLE_PASSWORD_HASH,
      '$scrypt$test',
      '$scrypt$v=1$ln=30,r=8,p=1$AAAAAAAAAAAAAAAAAAAAAA$' + 'A'.repeat(43),
    ]) {
      const before = h.derivations;
      expect(await h.verify('x', bad)).toEqual({ ok: false, needsRehash: false });
      expect(h.derivations - before).toBe(1);
    }
    expect(parseHash('$scrypt$v=1$ln=17,r=8,p=1$AAAA$BBBB')).toBeNull();
  });

  it('sémaphore : au-delà de la file, 503 SERVICE_BUSY', async () => {
    const h = new PasswordHasher({ ...fast, concurrency: 1, maxQueue: 2 });
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => h.hash('saturation test')),
    );
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(rejected).toHaveLength(2);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(AppError);
    expect(((rejected[0] as PromiseRejectedResult).reason as AppError).code).toBe('SERVICE_BUSY');
    // Le sémaphore se libère ensuite.
    await expect(h.hash('après saturation')).resolves.toMatch(/^\$scrypt\$/);
  });
});

describe('politique de mot de passe', () => {
  const ctx = {
    username: 'sophie',
    cabinetName: 'Cabinet Médical des Lilas',
    common: new Set(['motdepasse1234']),
  };

  it('liste embarquée de 10 000 mots de passe courants', () => {
    const list = loadCommonPasswords();
    expect(list.size).toBeGreaterThan(9000);
    expect(list.has('password')).toBe(true);
  });

  it.each([
    ['court', 'Entre 12 et 128'],
    ['MotDePasse1234', 'courant'],
    ['aaaaaaaaaaaaaaaa', 'simple'],
    ['xx-SOPHIE-2026-xx', 'identifiant'],
    ['cabinet medical des lilas!', 'cabinet'],
  ])('%s refusé', (pw, reason) => {
    expect(passwordPolicyViolation(pw, ctx)).toContain(reason);
  });

  it('accepte une phrase de passe sans règle de composition', () => {
    expect(passwordPolicyViolation('cheval agrafe batterie', ctx)).toBeNull();
    expect(fold('Cabinet Médical')).toBe('cabinetmedical');
  });
});
