/**
 * Stockage local de l'instantané hors ligne (§5.13, RT2-01) : IndexedDB `gs-offline` (store
 * `vault`) en production, mémoire pour les tests. Seul un enregistrement CHIFFRÉ y est écrit :
 * `{userId, username, salt, iterations, iv, ciphertext, etag, date}`. Aucune donnée de stock en
 * clair, aucun mot de passe, aucune clé (la clé est re-dérivée du mot de passe au déverrouillage).
 */
import type { OfflineSnapshot } from '@gestion-stock/shared/schemas/offline';

export interface OfflineMeta {
  /** Utilisateur propriétaire du cache : un autre utilisateur ne doit jamais le relire. */
  userId: number;
  /** Identifiant de connexion du propriétaire (pré-rempli à l'écran de déverrouillage). */
  username: string;
  instanceId: string;
  /** Instant ISO de fraîcheur de l'instantané. */
  fetchedAt: string;
  /** ETag de l'instantané (revalidation `If-None-Match`). */
  etag?: string;
  /** Nom affiché du propriétaire (stocké chiffré). */
  displayName?: string;
}

/** Instantané déchiffré, en mémoire uniquement. */
export interface StoredSnapshot {
  meta: OfflineMeta;
  snapshot: OfflineSnapshot;
}

/** Enregistrement persistant : métadonnées minimales en clair + charge utile chiffrée AES-GCM. */
export interface EncryptedRecord {
  v: 1;
  userId: number;
  username: string;
  /** Sel PBKDF2 (16 octets), propre à l'utilisateur et au poste. */
  salt: Uint8Array;
  iterations: number;
  /** Vecteur d'initialisation AES-GCM (12 octets), neuf à chaque écriture. */
  iv: Uint8Array;
  ciphertext: Uint8Array;
  etag?: string;
  /** Date de fraîcheur (péremption à 7 jours vérifiable sans clé) ; liée au chiffré par l'AAD. */
  date: string;
}

export interface OfflineStore {
  load(): Promise<EncryptedRecord | null>;
  save(record: EncryptedRecord): Promise<void>;
  clear(): Promise<void>;
}

export class MemoryOfflineStore implements OfflineStore {
  private record: EncryptedRecord | null = null;

  load(): Promise<EncryptedRecord | null> {
    return Promise.resolve(this.record ? structuredClone(this.record) : null);
  }

  save(record: EncryptedRecord): Promise<void> {
    this.record = structuredClone(record);
    return Promise.resolve();
  }

  clear(): Promise<void> {
    this.record = null;
    return Promise.resolve();
  }
}

export const DB_NAME = 'gs-offline';
/** v2 (RT2-01) : stores en clair `snapshot`/`meta` de la v1 supprimés à la mise à niveau. */
const DB_VERSION = 2;
export const VAULT_STORE = 'vault';
const LEGACY_STORES = ['snapshot', 'meta'];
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
        for (const name of LEGACY_STORES) {
          if (db.objectStoreNames.contains(name)) db.deleteObjectStore(name);
        }
        if (!db.objectStoreNames.contains(VAULT_STORE)) db.createObjectStore(VAULT_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Ouverture IndexedDB impossible'));
    });
    return this.dbPromise;
  }

  async load(): Promise<EncryptedRecord | null> {
    const db = await this.open();
    const tx = db.transaction(VAULT_STORE, 'readonly');
    const record = (await request(tx.objectStore(VAULT_STORE).get(KEY))) as
      EncryptedRecord | undefined;
    return record ?? null;
  }

  async save(record: EncryptedRecord): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(VAULT_STORE, 'readwrite');
    tx.objectStore(VAULT_STORE).put(record, KEY);
    await done(tx);
  }

  async clear(): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(VAULT_STORE, 'readwrite');
    tx.objectStore(VAULT_STORE).clear();
    await done(tx);
  }
}

/** Magasin du navigateur ; mémoire si IndexedDB est indisponible (navigation privée, tests). */
export function createDefaultStore(): OfflineStore {
  const factory = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  return factory ? new IndexedDbOfflineStore(factory) : new MemoryOfflineStore();
}
