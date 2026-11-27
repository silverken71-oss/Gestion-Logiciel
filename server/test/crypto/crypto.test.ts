import { mkdtempSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DecryptionError, getSecret, open, putSecret, seal } from '../../src/crypto/aead.js';
import { Keystore, loadOrCreateKeystore } from '../../src/crypto/keystore.js';
import {
  base32Encode,
  randomToken,
  recoveryCode,
  safeEqual,
  setupToken,
  sha256Hex,
} from '../../src/crypto/tokens.js';
import { createWithTx } from '../../src/db/tx.js';
import { createTestDb } from '../helpers/test-db.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});
const tempDir = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'gs-keys-'));
  dirs.push(d);
  return d;
};

describe('AES-256-GCM', () => {
  const key = Keystore.random().subkey('smtp');

  it('chiffre puis déchiffre avec la même AAD', () => {
    const s = seal(key, 'mot de passe SMTP', 'smtp_password');
    expect(s.nonce).toHaveLength(12);
    expect(s.tag).toHaveLength(16);
    expect(s.ciphertext.toString('utf8')).not.toContain('mot de passe');
    expect(open(key, s, 'smtp_password').toString('utf8')).toBe('mot de passe SMTP');
  });

  it('utilise un nonce différent à chaque chiffrement', () => {
    expect(seal(key, 'x', 'a').nonce.equals(seal(key, 'x', 'a').nonce)).toBe(false);
  });

  it('détecte altération du chiffré, de l’étiquette, de l’AAD ou de la clé', () => {
    const s = seal(key, 'secret', 'smtp_password');
    const flip = (b: Buffer): Buffer => {
      const c = Buffer.from(b);
      c[0] = (c[0] ?? 0) ^ 1;
      return c;
    };
    expect(() => open(key, { ...s, ciphertext: flip(s.ciphertext) }, 'smtp_password')).toThrow(
      DecryptionError,
    );
    expect(() => open(key, { ...s, tag: flip(s.tag) }, 'smtp_password')).toThrow(DecryptionError);
    expect(() => open(key, s, 'tls_ca_key')).toThrow(DecryptionError);
    expect(() => open(Keystore.random().subkey('smtp'), s, 'smtp_password')).toThrow(
      DecryptionError,
    );
  });

  it('stocke un secret chiffré en base et le relit', () => {
    const t = createTestDb();
    try {
      const ks = Keystore.random();
      const withTx = createWithTx(t.db);
      withTx((tx) => putSecret(tx, ks, 'smtp_password', 'p@ss', new Date()));
      withTx((tx) => putSecret(tx, ks, 'smtp_password', 'p@ss2', new Date()));
      expect(withTx((tx) => getSecret(tx, ks, 'smtp_password'))?.toString()).toBe('p@ss2');
      expect(withTx((tx) => getSecret(tx, ks, 'tls_ca_key'))).toBeNull();
      const raw = t.db.prepare('SELECT ciphertext FROM secrets').get() as {
        ciphertext: Uint8Array;
      };
      expect(Buffer.from(raw.ciphertext).toString()).not.toContain('p@ss');
      expect(() => withTx((tx) => getSecret(tx, Keystore.random(), 'smtp_password'))).toThrow(
        DecryptionError,
      );
    } finally {
      t.cleanup();
    }
  });
});

describe('keystore', () => {
  it('crée master.key (32 octets, 0600) puis la recharge à l’identique', () => {
    const dir = tempDir();
    const first = loadOrCreateKeystore(dir);
    expect(first.created).toBe(true);
    const file = join(dir, 'keys', 'master.key');
    expect(statSync(file).size).toBe(32);
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    const second = loadOrCreateKeystore(dir);
    expect(second.created).toBe(false);
    expect(second.keystore.subkey('audit-hmac').equals(first.keystore.subkey('audit-hmac'))).toBe(
      true,
    );
  });

  it('dérive des sous-clés distinctes par usage', () => {
    const ks = Keystore.random();
    expect(ks.subkey('smtp').equals(ks.subkey('audit-hmac'))).toBe(false);
    expect(ks.subkey('smtp')).toHaveLength(32);
  });

  it.skipIf(process.platform === 'win32')('resserre des droits trop ouverts', () => {
    const dir = tempDir();
    loadOrCreateKeystore(dir);
    const file = join(dir, 'keys', 'master.key');
    chmodSync(file, 0o644);
    expect(loadOrCreateKeystore(dir).permissionsFixed).toBe(true);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('refuse une clé corrompue', () => {
    const dir = tempDir();
    loadOrCreateKeystore(dir);
    writeFileSync(join(dir, 'keys', 'master.key'), 'court');
    expect(() => loadOrCreateKeystore(dir)).toThrow(/corrompue/);
  });
});

describe('jetons', () => {
  it('produit des jetons aléatoires de 256 bits', () => {
    const a = randomToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(a);
  });

  it('hache en SHA-256 hexadécimal', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('compare à temps constant', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });

  it('encode en base32 RFC 4648 (vecteurs)', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Encode(Buffer.from('f'))).toBe('MY');
  });

  it('formate jeton d’installation et code de récupération', () => {
    expect(setupToken()).toMatch(/^[A-Z2-7]{26}$/);
    expect(recoveryCode()).toMatch(/^[A-Z2-7]{5}(-[A-Z2-7]{5}){4}$/);
  });
});
