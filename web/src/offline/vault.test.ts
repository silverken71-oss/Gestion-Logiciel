import { describe, expect, it } from 'vitest';
import type { OfflineSnapshot } from '@gestion-stock/shared/schemas/offline';
import { MemoryOfflineStore, type EncryptedRecord } from './store.js';
import { OfflineCache, OfflineUnlockError, refreshSnapshot } from './sync.js';
import {
  BASE_DELAY_MS,
  delayAfter,
  MAX_DELAY_MS,
  MAX_FAILURES,
  UnlockThrottle,
  type ThrottleStorage,
} from './unlock-throttle.js';
import { deriveKey, openJson, PBKDF2_ITERATIONS, sealJson } from './vault-crypto.js';

const PASSWORD = 'Un-mot-de-passe-solide-2026!';
const USER = { id: 7, username: 'dr.martin' };
const T0 = new Date('2026-11-20T09:00:00Z');
const ITER = 1000;

const SNAPSHOT: OfflineSnapshot = {
  schemaVersion: 1,
  instanceId: 'b'.repeat(32),
  generatedAt: '2026-11-20T08:30:00.000Z',
  cabinetName: 'Cabinet du Parc',
  timezone: 'Europe/Paris',
  expiryTiers: [90, 30, 7],
  kitDefaults: { defaultKitPeriodDays: 30 },
  products: [
    {
      id: 1,
      name: 'Morphine 10 mg',
      categoryName: 'Stupéfiants',
      stockUnit: 'ampoule',
      lowThreshold: 2,
      targetQty: 10,
      tracksLot: true,
      expiryRequired: true,
      coldChain: false,
      narcotic: true,
      sample: false,
      hadStock: true,
    },
  ],
  barcodes: [],
  locations: [
    { id: 1, name: 'Coffre bureau 2', type: 'reserve', checkPeriodDays: null, lastCheckAt: null },
  ],
  lots: [{ id: 1, productId: 1, lotNumber: 'LOT-STUP-1', expiryDate: '2027-01-01' }],
  stockLines: [{ lotId: 1, locationId: 1, quantity: 5 }],
  kitItems: [],
};

class MemStorage implements ThrottleStorage {
  data = new Map<string, string>();
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.data.set(k, v);
  }
  removeItem(k: string): void {
    this.data.delete(k);
  }
}

function newCache(
  store: MemoryOfflineStore,
  opts: { now?: () => Date; clock?: () => number } = {},
): OfflineCache {
  return new OfflineCache({
    store,
    now: opts.now ?? (() => T0),
    iterations: ITER,
    throttle: new UnlockThrottle(new MemStorage(), opts.clock ?? (() => 0)),
  });
}

async function filled(store = new MemoryOfflineStore()): Promise<OfflineCache> {
  const cache = newCache(store);
  await cache.unlockForUser(USER, PASSWORD);
  await cache.write(USER.id, SNAPSHOT, { etag: '"v1"', displayName: 'Dr Martin' });
  return cache;
}

/** Tout le contenu persistant, octets décodés en texte (recherche de fuites en clair). */
function asText(record: EncryptedRecord | null): string {
  return JSON.stringify(record, (_k, v: unknown) =>
    v instanceof Uint8Array ? new TextDecoder('latin1').decode(v) : v,
  );
}

describe('RT2-01 : primitives WebCrypto', () => {
  it('PBKDF2 600 000 itérations par défaut, clé AES-GCM non extractible', async () => {
    expect(PBKDF2_ITERATIONS).toBeGreaterThanOrEqual(600_000);
    const key = await deriveKey(PASSWORD, new Uint8Array(16), 1000);
    expect(key.extractable).toBe(false);
    expect(key.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
    await expect(globalThis.crypto.subtle.exportKey('raw', key)).rejects.toThrow();
  });

  it('chiffre/déchiffre ; refuse un autre mot de passe, sel ou AAD', async () => {
    const salt = new Uint8Array(16).fill(1);
    const key = await deriveKey(PASSWORD, salt, 1000);
    const sealed = await sealJson(key, { a: 'secret' }, 'aad');
    expect(await openJson(key, sealed, 'aad')).toEqual({ a: 'secret' });
    await expect(openJson(key, sealed, 'autre-aad')).rejects.toThrow();
    const wrong = await deriveKey('mauvais', salt, 1000);
    await expect(openJson(wrong, sealed, 'aad')).rejects.toThrow();
    const otherSalt = await deriveKey(PASSWORD, new Uint8Array(16).fill(2), 1000);
    await expect(openJson(otherSalt, sealed, 'aad')).rejects.toThrow();
  });
});

describe('RT2-01 : cache chiffré au repos', () => {
  it('ne contient aucune donnée de stock en clair, seulement les métadonnées prévues', async () => {
    const store = new MemoryOfflineStore();
    await filled(store);
    const record = await store.load();
    expect(Object.keys(record ?? {}).sort()).toEqual(
      ['ciphertext', 'date', 'etag', 'iterations', 'iv', 'salt', 'userId', 'username', 'v'].sort(),
    );
    expect(record?.salt).toHaveLength(16);
    expect(record?.iv).toHaveLength(12);
    const text = asText(record);
    for (const secret of ['Morphine', 'Coffre', 'LOT-STUP', 'Stupéfiants', 'narcotic', 'Dr Martin'])
      expect(text).not.toContain(secret);
    expect(text).not.toContain(PASSWORD);
  });

  it('sans clé (session restaurée, rechargement) : pas de lecture, pas d’écriture', async () => {
    const store = new MemoryOfflineStore();
    await filled(store);
    const before = await store.load();
    const fresh = newCache(store);
    expect(await fresh.read(USER.id)).toBeNull();
    expect(await fresh.write(USER.id, SNAPSHOT)).toBeNull();
    const client = { callConditional: () => Promise.reject(new Error('non appelé')) } as never;
    expect((await refreshSnapshot(client, fresh, USER.id)).status).toBe('locked');
    expect(await store.load()).toEqual(before);
  });

  it('expiration : clé oubliée, cache conservé mais illisible sans mot de passe', async () => {
    const store = new MemoryOfflineStore();
    const cache = await filled(store);
    cache.lock();
    expect(await cache.read(USER.id)).toBeNull();
    expect(await store.load()).not.toBeNull();
    expect(await cache.lockedInfo()).toEqual({
      userId: USER.id,
      username: USER.username,
      fetchedAt: SNAPSHOT.generatedAt,
    });
  });

  it('effacé après 7 jours même sans clé', async () => {
    const store = new MemoryOfflineStore();
    await filled(store);
    const later = newCache(store, { now: () => new Date('2026-11-28T09:00:00Z') });
    expect(await later.lockedInfo()).toBeNull();
    expect(await store.load()).toBeNull();
  });

  it('une date en clair modifiée (prolonger la péremption) rend le cache indéchiffrable', async () => {
    const store = new MemoryOfflineStore();
    await filled(store);
    const record = (await store.load())!;
    await store.save({ ...record, date: '2026-11-27T00:00:00.000Z' });
    const cache = newCache(store);
    await expect(cache.unlock(USER.username, PASSWORD)).rejects.toMatchObject({
      code: 'BAD_CREDENTIALS',
    });
  });

  it('reconnexion du même utilisateur : même sel conservé ; autre utilisateur : effacé', async () => {
    const store = new MemoryOfflineStore();
    await filled(store);
    const salt = (await store.load())?.salt;
    const again = newCache(store);
    await again.unlockForUser(USER, PASSWORD);
    expect((await store.load())?.salt).toEqual(salt);
    expect((await again.read(USER.id))?.snapshot).toEqual(SNAPSHOT);
    const other = newCache(store);
    await other.unlockForUser({ id: 8, username: 'ide.durand' }, 'autre-mot-de-passe');
    expect(await store.load()).toBeNull();
  });

  it('connexion avec un mot de passe qui ne déchiffre plus (changé ailleurs) : effacé', async () => {
    const store = new MemoryOfflineStore();
    await filled(store);
    const cache = newCache(store);
    await cache.unlockForUser(USER, 'Nouveau-mot-de-passe-2026!');
    expect(await store.load()).toBeNull();
    expect(cache.hasKeyFor(USER.id)).toBe(true);
  });

  it('changement de mot de passe : ré-chiffré, ancien mot de passe refusé', async () => {
    const store = new MemoryOfflineStore();
    const cache = await filled(store);
    const oldSalt = (await store.load())?.salt;
    await cache.rekey(USER, 'Nouveau-mot-de-passe-2026!');
    expect((await store.load())?.salt).not.toEqual(oldSalt);
    const offline = newCache(store);
    await expect(offline.unlock(USER.username, PASSWORD)).rejects.toBeInstanceOf(
      OfflineUnlockError,
    );
    const ok = await offline.unlock(USER.username, 'Nouveau-mot-de-passe-2026!');
    expect(ok.snapshot).toEqual(SNAPSHOT);
  });

  it('clé obsolète d’un autre onglet après ré-chiffrement : n’écrase pas le cache', async () => {
    const store = new MemoryOfflineStore();
    const tabA = await filled(store);
    const tabB = newCache(store);
    await tabB.unlockForUser(USER, PASSWORD);
    await tabB.rekey(USER, 'Nouveau-mot-de-passe-2026!');
    const after = await store.load();
    expect(await tabA.write(USER.id, SNAPSHOT)).toBeNull();
    expect(await store.load()).toEqual(after);
  });
});

describe('RT2-01 : déverrouillage hors ligne', () => {
  it('bon identifiant + mot de passe : instantané déchiffré (casse de l’identifiant ignorée)', async () => {
    const store = new MemoryOfflineStore();
    await filled(store);
    const cache = newCache(store);
    const record = await cache.unlock('  DR.Martin ', PASSWORD);
    expect(record.snapshot).toEqual(SNAPSHOT);
    expect(record.meta).toMatchObject({
      userId: 7,
      username: 'dr.martin',
      displayName: 'Dr Martin',
    });
    expect(cache.hasKeyFor(USER.id)).toBe(true);
  });

  it('mauvais mot de passe ou autre identifiant : refus neutre', async () => {
    const store = new MemoryOfflineStore();
    await filled(store);
    const cache = newCache(store);
    await expect(cache.unlock(USER.username, 'mauvais')).rejects.toMatchObject({
      code: 'BAD_CREDENTIALS',
    });
    await expect(cache.unlock('ide.durand', PASSWORD)).rejects.toMatchObject({
      code: 'BAD_CREDENTIALS',
    });
    expect(cache.hasKeyFor(USER.id)).toBe(false);
  });

  it('aucun cache : NO_CACHE', async () => {
    await expect(newCache(new MemoryOfflineStore()).unlock('x', 'y')).rejects.toMatchObject({
      code: 'NO_CACHE',
    });
  });

  it('délai croissant après 3 échecs, puis effacement après 10 échecs', async () => {
    const store = new MemoryOfflineStore();
    await filled(store);
    let clock = 0;
    const cache = newCache(store, { clock: () => clock });
    const attempt = (): Promise<unknown> =>
      cache.unlock(USER.username, 'mauvais').catch((e: unknown) => e);
    for (let i = 1; i <= 2; i++)
      expect(await attempt()).toMatchObject({ code: 'BAD_CREDENTIALS', waitMs: 0 });
    expect(await attempt()).toMatchObject({ code: 'BAD_CREDENTIALS', waitMs: BASE_DELAY_MS });
    // Pendant le délai, même le bon mot de passe est refusé sans être essayé.
    expect(await cache.unlock(USER.username, PASSWORD).catch((e: unknown) => e)).toMatchObject({
      code: 'THROTTLED',
    });
    for (let i = 4; i < MAX_FAILURES; i++) {
      clock += MAX_DELAY_MS;
      expect(await attempt()).toMatchObject({ waitMs: delayAfter(i) });
    }
    clock += MAX_DELAY_MS;
    expect(await attempt()).toMatchObject({ code: 'WIPED' });
    expect(await store.load()).toBeNull();
  });

  it('le compteur survit au rechargement et se remet à zéro après succès', () => {
    const storage = new MemStorage();
    const first = new UnlockThrottle(storage, () => 0);
    first.recordFailure();
    first.recordFailure();
    first.recordFailure();
    const reloaded = new UnlockThrottle(storage, () => 1000);
    expect(reloaded.waitMs()).toBe(BASE_DELAY_MS - 1000);
    reloaded.reset();
    expect(new UnlockThrottle(storage, () => 0).waitMs()).toBe(0);
    expect(delayAfter(50)).toBe(MAX_DELAY_MS);
  });
});
