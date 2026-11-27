/**
 * Synchronisation de l'instantané hors ligne (§7.1) : récupération, validation zod avant
 * stockage, liaison utilisateur, péremption (7 jours), effacement, et chiffrement au repos par
 * une clé dérivée du mot de passe (RT2-01, cf. `vault-crypto.ts`).
 *
 * Cycle de vie de la clé (en mémoire, jamais stockée) :
 * - connexion avec mot de passe → `unlockForUser` (réutilise le sel du cache si le mot de passe
 *   le déchiffre, sinon efface et tire un nouveau sel) ;
 * - session restaurée après rechargement (aucun mot de passe saisi) → pas de clé : le cache
 *   chiffré existant est conservé tel quel mais n'est PAS mis à jour (choix le plus simple et
 *   robuste ; il sera rafraîchi à la prochaine connexion, ou après un déverrouillage hors ligne) ;
 * - hors ligne → `unlock(identifiant, mot de passe)` : réussite du déchiffrement AES-GCM =
 *   mot de passe vérifié ; tentatives limitées (`UnlockThrottle`) ;
 * - expiration par inactivité → `lock()` (le cache reste, chiffré) ; déconnexion, révocation,
 *   changement d'utilisateur, plus de 7 jours, 10 échecs → `clear()` ;
 * - changement de mot de passe → `rekey()` (nouveau sel, ré-chiffrement).
 */
import { OfflineSnapshot } from '@gestion-stock/shared/schemas/offline';
import type { ApiClient } from '../api/client.js';
import { ApiError } from '../api/errors.js';
import type { EncryptedRecord, OfflineStore, StoredSnapshot } from './store.js';
import { UnlockThrottle } from './unlock-throttle.js';
import {
  deriveKey,
  openJson,
  PBKDF2_ITERATIONS,
  randomBytes,
  SALT_BYTES,
  sealJson,
} from './vault-crypto.js';

export const MAX_SNAPSHOT_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

export interface OfflineCacheOptions {
  store: OfflineStore;
  now?: () => Date;
  /** Itérations PBKDF2 pour un nouveau sel, et minimum accepté à la lecture (tests : moins). */
  iterations?: number;
  throttle?: UnlockThrottle;
}

export interface OfflineOwner {
  id: number;
  username: string;
}

/** Cache verrouillé présent sur le poste (écran de déverrouillage). */
export interface LockedCacheInfo {
  userId: number;
  username: string;
  fetchedAt: string;
}

export type OfflineUnlockErrorCode = 'NO_CACHE' | 'BAD_CREDENTIALS' | 'THROTTLED' | 'WIPED';

export class OfflineUnlockError extends Error {
  constructor(
    readonly code: OfflineUnlockErrorCode,
    readonly waitMs = 0,
  ) {
    super(code);
    this.name = 'OfflineUnlockError';
  }
}

interface HeldKey {
  userId: number;
  username: string;
  salt: Uint8Array;
  iterations: number;
  key: CryptoKey;
}

interface Payload {
  snapshot: unknown;
  instanceId: string;
  displayName?: string;
}

function normalizeUsername(value: string): string {
  return value.normalize('NFC').trim().toLowerCase();
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Données additionnelles authentifiées : toute altération des métadonnées en clair est détectée. */
function aadOf(
  r: Pick<EncryptedRecord, 'v' | 'userId' | 'username' | 'iterations' | 'date' | 'etag'>,
): string {
  return JSON.stringify([
    'gs-offline',
    r.v,
    r.userId,
    r.username,
    r.iterations,
    r.date,
    r.etag ?? null,
  ]);
}

/** Règles de validité du cache (propriétaire, âge, chiffrement) au-dessus d'un magasin brut. */
export class OfflineCache {
  private readonly store: OfflineStore;
  private readonly now: () => Date;
  private readonly iterations: number;
  private readonly throttle: UnlockThrottle;
  private held: HeldKey | null = null;

  constructor(options: OfflineCacheOptions) {
    this.store = options.store;
    this.now = options.now ?? (() => new Date());
    this.iterations = options.iterations ?? PBKDF2_ITERATIONS;
    this.throttle = options.throttle ?? new UnlockThrottle();
  }

  /** Enregistrement non périmé (sinon effacé). */
  private async loadValid(): Promise<EncryptedRecord | null> {
    const stored = await this.store.load();
    if (!stored) return null;
    const age = this.now().getTime() - Date.parse(stored.date);
    if (stored.v !== 1 || !(age <= MAX_SNAPSHOT_AGE_MS) || stored.iterations < this.iterations) {
      await this.store.clear();
      return null;
    }
    return stored;
  }

  private async decrypt(key: CryptoKey, stored: EncryptedRecord): Promise<StoredSnapshot> {
    const payload = (await openJson(key, stored, aadOf(stored))) as Payload;
    const parsed = OfflineSnapshot.safeParse(payload.snapshot);
    if (!parsed.success) throw new Error('Instantané déchiffré invalide');
    return {
      snapshot: parsed.data,
      meta: {
        userId: stored.userId,
        username: stored.username,
        instanceId: parsed.data.instanceId,
        fetchedAt: stored.date,
        ...(stored.etag ? { etag: stored.etag } : {}),
        ...(typeof payload.displayName === 'string' ? { displayName: payload.displayName } : {}),
      },
    };
  }

  private async persist(held: HeldKey, record: StoredSnapshot): Promise<StoredSnapshot> {
    const base = {
      v: 1 as const,
      userId: held.userId,
      username: held.username,
      salt: held.salt,
      iterations: held.iterations,
      date: record.meta.fetchedAt,
      ...(record.meta.etag ? { etag: record.meta.etag } : {}),
    };
    const payload: Payload = {
      snapshot: record.snapshot,
      instanceId: record.snapshot.instanceId,
      ...(record.meta.displayName ? { displayName: record.meta.displayName } : {}),
    };
    const sealed = await sealJson(held.key, payload, aadOf(base));
    await this.store.save({ ...base, iv: sealed.iv, ciphertext: sealed.ciphertext });
    return record;
  }

  /** Clé utilisable pour écrire : même utilisateur et même sel que l'enregistrement en place. */
  private async writableKey(userId: number): Promise<HeldKey | null> {
    const held = this.held;
    if (!held || held.userId !== userId) return null;
    const current = await this.store.load();
    if (current && current.userId !== userId) {
      await this.store.clear();
      return held;
    }
    // Ré-chiffré ailleurs (changement de mot de passe dans un autre onglet) : clé obsolète.
    if (current && !sameBytes(current.salt, held.salt)) {
      this.held = null;
      return null;
    }
    return held;
  }

  /** Clé disponible en mémoire pour cet utilisateur ? */
  hasKeyFor(userId: number): boolean {
    return this.held?.userId === userId;
  }

  /**
   * Connexion réussie avec mot de passe : dérive la clé. Le cache existant est conservé s'il
   * appartient à cet utilisateur et se déchiffre avec ce mot de passe, sinon effacé.
   */
  async unlockForUser(user: OfflineOwner, password: string): Promise<void> {
    this.held = null;
    const stored = await this.loadValid();
    if (stored && stored.userId === user.id && stored.username === user.username) {
      const key = await deriveKey(password, stored.salt, stored.iterations);
      try {
        await this.decrypt(key, stored);
        this.held = {
          userId: user.id,
          username: user.username,
          salt: stored.salt,
          iterations: stored.iterations,
          key,
        };
        this.throttle.reset();
        return;
      } catch {
        // Mot de passe changé depuis (autre poste) ou cache altéré : effacement.
      }
    }
    if (stored) await this.store.clear();
    this.held = await this.freshKey(user, password);
    this.throttle.reset();
  }

  private async freshKey(user: OfflineOwner, password: string): Promise<HeldKey> {
    const salt = randomBytes(SALT_BYTES);
    const key = await deriveKey(password, salt, this.iterations);
    return { userId: user.id, username: user.username, salt, iterations: this.iterations, key };
  }

  /** Changement de mot de passe : nouveau sel, ré-chiffrement (ou effacement si illisible). */
  async rekey(user: OfflineOwner, newPassword: string): Promise<void> {
    const current = await this.read(user.id);
    this.held = await this.freshKey(user, newPassword);
    if (current) await this.persist(this.held, current);
    else await this.store.clear();
  }

  /** Oublie la clé (expiration par inactivité) : le cache reste, chiffré. */
  lock(): void {
    this.held = null;
  }

  /** Cache présent et non périmé (identifiant à pré-remplir), sans rien déchiffrer. */
  async lockedInfo(): Promise<LockedCacheInfo | null> {
    const stored = await this.loadValid();
    return stored
      ? { userId: stored.userId, username: stored.username, fetchedAt: stored.date }
      : null;
  }

  /** Déverrouillage hors ligne : vérifie le mot de passe par déchiffrement. */
  async unlock(username: string, password: string): Promise<StoredSnapshot> {
    const wait = this.throttle.waitMs();
    if (wait > 0) throw new OfflineUnlockError('THROTTLED', wait);
    const stored = await this.loadValid();
    if (!stored) throw new OfflineUnlockError('NO_CACHE');
    // Dérivation même si l'identifiant diffère : même coût, même réponse neutre.
    const key = await deriveKey(password, stored.salt, stored.iterations);
    try {
      if (normalizeUsername(username) !== normalizeUsername(stored.username)) throw new Error('id');
      const record = await this.decrypt(key, stored);
      this.held = {
        userId: stored.userId,
        username: stored.username,
        salt: stored.salt,
        iterations: stored.iterations,
        key,
      };
      this.throttle.reset();
      return record;
    } catch {
      const { waitMs, wipe } = this.throttle.recordFailure();
      if (wipe) {
        await this.clear();
        throw new OfflineUnlockError('WIPED');
      }
      throw new OfflineUnlockError('BAD_CREDENTIALS', waitMs);
    }
  }

  /** Instantané déchiffré pour cet utilisateur (clé requise) ; autre propriétaire → effacé. */
  async read(userId: number): Promise<StoredSnapshot | null> {
    const stored = await this.loadValid();
    if (!stored) return null;
    if (stored.userId !== userId) {
      await this.store.clear();
      return null;
    }
    const held = this.held;
    if (held?.userId !== userId) return null;
    if (!sameBytes(stored.salt, held.salt)) {
      this.held = null;
      return null;
    }
    try {
      return await this.decrypt(held.key, stored);
    } catch {
      // Chiffré altéré : rien de relisible.
      await this.store.clear();
      return null;
    }
  }

  /** Enregistre (chiffré) un instantané ; `null` si aucune clé n'est disponible pour cet utilisateur. */
  async write(
    userId: number,
    snapshot: OfflineSnapshot,
    extra: { etag?: string | null; displayName?: string } = {},
  ): Promise<StoredSnapshot | null> {
    const held = await this.writableKey(userId);
    if (!held) return null;
    return this.persist(held, {
      snapshot,
      meta: {
        userId,
        username: held.username,
        instanceId: snapshot.instanceId,
        fetchedAt: snapshot.generatedAt,
        ...(extra.etag ? { etag: extra.etag } : {}),
        ...(extra.displayName ? { displayName: extra.displayName } : {}),
      },
    });
  }

  /** 304 : contenu inchangé ; date de fraîcheur renouvelée (ré-chiffrement, AAD neuve). */
  async touch(record: StoredSnapshot, displayName?: string): Promise<StoredSnapshot | null> {
    const held = await this.writableKey(record.meta.userId);
    if (!held) return null;
    return this.persist(held, {
      snapshot: record.snapshot,
      meta: {
        ...record.meta,
        fetchedAt: this.now().toISOString(),
        ...(displayName ? { displayName } : {}),
      },
    });
  }

  /** Effacement complet (et oubli de la clé). */
  async clear(): Promise<void> {
    this.held = null;
    this.throttle.reset();
    await this.store.clear();
  }
}

export type RefreshResult =
  | { status: 'updated'; record: StoredSnapshot }
  | { status: 'unchanged'; record: StoredSnapshot }
  | { status: 'disabled' }
  /** Aucune clé en mémoire (session restaurée sans saisie du mot de passe) : cache non mis à jour. */
  | { status: 'locked' };

/** Récupère l'instantané du serveur, le valide, le stocke. */
export async function refreshSnapshot(
  client: Pick<ApiClient, 'callConditional'>,
  cache: OfflineCache,
  userId: number,
  displayName?: string,
): Promise<RefreshResult> {
  if (!cache.hasKeyFor(userId)) return { status: 'locked' };
  const current = await cache.read(userId);
  let raw: unknown;
  let etag: string | null = null;
  try {
    const res = await client.callConditional('offlineSnapshot', current?.meta.etag ?? null);
    if (res.notModified) {
      // 304 sans cache local lisible est impossible (aucun If-None-Match envoyé) : on réessaie à vide.
      if (!current) throw new ApiError('UNEXPECTED_RESPONSE', 304);
      const touched = await cache.touch(current, displayName);
      return touched ? { status: 'unchanged', record: touched } : { status: 'locked' };
    }
    raw = res.data;
    etag = res.etag;
  } catch (e: unknown) {
    // Consultation hors ligne désactivée par l'administrateur : on n'en garde rien.
    if (e instanceof ApiError && e.code === 'FORBIDDEN') {
      await cache.clear();
      return { status: 'disabled' };
    }
    throw e;
  }
  const parsed = OfflineSnapshot.safeParse(raw);
  if (!parsed.success) throw new ApiError('UNEXPECTED_RESPONSE', 200);
  const record = await cache.write(userId, parsed.data, { etag, displayName });
  return record ? { status: 'updated', record } : { status: 'locked' };
}

export interface SyncSchedulerOptions {
  refresh: () => Promise<void>;
  intervalMs?: number;
  /** Cible des événements de visibilité (tests). */
  doc?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
}

/** Rafraîchissement périodique (5 min) et au retour de visibilité de l'onglet. */
export function startSyncScheduler(options: SyncSchedulerOptions): () => void {
  const doc = options.doc ?? document;
  const run = (): void => {
    void options.refresh().catch(() => undefined);
  };
  const timer = setInterval(run, options.intervalMs ?? REFRESH_INTERVAL_MS);
  const onVisibility = (): void => {
    if (doc.visibilityState === 'visible') run();
  };
  doc.addEventListener('visibilitychange', onVisibility);
  return () => {
    clearInterval(timer);
    doc.removeEventListener('visibilitychange', onVisibility);
  };
}

/**
 * Identité minimale pour démarrer hors ligne quand le serveur est injoignable dès l'ouverture :
 * instantané du poste DÉCHIFFRÉ après ressaisie du mot de passe (RT2-01). Rôle « utilisateur » (aucun écran d'administration) et
 * jeton CSRF vide : aucune écriture n'est possible (garde d'écriture) tant que le serveur ne
 * répond pas.
 */
export const OFFLINE_CSRF_MARKER = '';

export function offlineIdentity(record: StoredSnapshot): {
  user: {
    id: number;
    username: string;
    displayName: string;
    role: 'user';
    mustChangePassword: false;
    lastLoginAt: null;
  };
  csrfToken: string;
  publicSettings: {
    cabinetName: string;
    timezone: string;
    expiryTiers: number[];
    defaultKitPeriodDays: number;
    soundFeedback: boolean;
    offlineEnabled: true;
  };
  idleTimeoutSec: number;
} {
  const { snapshot, meta } = record;
  return {
    user: {
      id: meta.userId,
      username: meta.username,
      displayName: meta.displayName ?? 'Session hors ligne',
      role: 'user',
      mustChangePassword: false,
      lastLoginAt: null,
    },
    csrfToken: OFFLINE_CSRF_MARKER,
    publicSettings: {
      cabinetName: snapshot.cabinetName,
      timezone: snapshot.timezone,
      expiryTiers: snapshot.expiryTiers,
      defaultKitPeriodDays: snapshot.kitDefaults.defaultKitPeriodDays,
      soundFeedback: false,
      offlineEnabled: true,
    },
    idleTimeoutSec: 24 * 60 * 60,
  };
}
