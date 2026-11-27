/**
 * Stockage local de l'instantané hors ligne (§5.13) : IndexedDB `gs-offline` (stores `snapshot`
 * et `meta`) en production, mémoire pour les tests. Aucune donnée d'authentification n'y est écrite.
 */
import type { OfflineSnapshot } from '@gestion-stock/shared/schemas/offline';

export interface OfflineMeta {
  /** Utilisateur propriétaire du cache : un autre utilisateur ne doit jamais le relire. */
  userId: number;
  instanceId: string;
  /** Instant ISO de génération de l'instantané côté serveur. */
  fetchedAt: string;
  /** ETag de l'instantané (revalidation `If-None-Match`), absent des anciens enregistrements. */
  etag?: string;
  /** Nom affiché du propriétaire : identité minimale pour un démarrage hors ligne. */
  displayName?: string;
}

export interface StoredSnapshot {
  meta: OfflineMeta;
  snapshot: OfflineSnapshot;
}

export interface OfflineStore {
  load(): Promise<StoredSnapshot | null>;
  /** Remplace l'ensemble (instantané + méta) en une seule opération. */
  save(record: StoredSnapshot): Promise<void>;
  clear(): Promise<void>;
}

export class MemoryOfflineStore implements OfflineStore {
  private record: StoredSnapshot | null = null;

  load(): Promise<StoredSnapshot | null> {
    return Promise.resolve(this.record ? structuredClone(this.record) : null);
  }

  save(record: StoredSnapshot): Promise<void> {
    this.record = structuredClone(record);
    return Promise.resolve();
  }

  clear(): Promise<void> {
    this.record = null;
    return Promise.resolve();
  }
}

export const DB_NAME = 'gs-offline';
const DB_VERSION = 1;
const SNAPSHOT_STORE = 'snapshot';
const META_STORE = 'meta';
const KEY = 'current';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Erreur IndexedDB'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Erreur IndexedDB'));
    tx.onabort = () => reject(tx.error ?? new Error('Transaction IndexedDB annulée'));
  });
}

export class IndexedDbOfflineStore implements OfflineStore {
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(private readonly factory: IDBFactory) {}

  private open(): Promise<IDBDatabase> {
    this.dbPromise ??= new Promise((resolve, reject) => {
      const req = this.factory.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore(SNAPSHOT_STORE);
        db.createObjectStore(META_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Ouverture IndexedDB impossible'));
    });
    return this.dbPromise;
  }

  async load(): Promise<StoredSnapshot | null> {
    const db = await this.open();
    const tx = db.transaction([SNAPSHOT_STORE, META_STORE], 'readonly');
    const [snapshot, meta] = (await Promise.all([
      request(tx.objectStore(SNAPSHOT_STORE).get(KEY)),
      request(tx.objectStore(META_STORE).get(KEY)),
    ])) as [OfflineSnapshot | undefined, OfflineMeta | undefined];
    return snapshot && meta ? { snapshot, meta } : null;
  }

  async save(record: StoredSnapshot): Promise<void> {
    const db = await this.open();
    const tx = db.transaction([SNAPSHOT_STORE, META_STORE], 'readwrite');
    tx.objectStore(SNAPSHOT_STORE).put(record.snapshot, KEY);
    tx.objectStore(META_STORE).put(record.meta, KEY);
    await done(tx);
  }

  async clear(): Promise<void> {
    const db = await this.open();
    const tx = db.transaction([SNAPSHOT_STORE, META_STORE], 'readwrite');
    tx.objectStore(SNAPSHOT_STORE).clear();
    tx.objectStore(META_STORE).clear();
    await done(tx);
  }
}

/** Magasin du navigateur ; mémoire si IndexedDB est indisponible (navigation privée, tests). */
export function createDefaultStore(): OfflineStore {
  const factory = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  return factory ? new IndexedDbOfflineStore(factory) : new MemoryOfflineStore();
}
