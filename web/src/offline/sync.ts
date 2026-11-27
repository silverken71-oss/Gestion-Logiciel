/**
 * Synchronisation de l'instantané hors ligne (§7.1) : récupération, validation zod avant
 * stockage, liaison utilisateur + instance, péremption (7 jours) et effacement.
 */
import { OfflineSnapshot } from '@gestion-stock/shared/schemas/offline';
import type { ApiClient } from '../api/client.js';
import { ApiError } from '../api/errors.js';
import type { OfflineStore, StoredSnapshot } from './store.js';

export const MAX_SNAPSHOT_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

export interface OfflineCacheOptions {
  store: OfflineStore;
  now?: () => Date;
}

/** Règles de validité du cache (propriétaire, instance, âge) au-dessus d'un magasin brut. */
export class OfflineCache {
  private readonly store: OfflineStore;
  private readonly now: () => Date;

  constructor(options: OfflineCacheOptions) {
    this.store = options.store;
    this.now = options.now ?? (() => new Date());
  }

  /** Instantané relisible pour cet utilisateur ; sinon effacé et `null`. */
  async read(userId: number): Promise<StoredSnapshot | null> {
    const stored = await this.store.load();
    if (!stored) return null;
    const age = this.now().getTime() - Date.parse(stored.meta.fetchedAt);
    if (stored.meta.userId !== userId || !(age <= MAX_SNAPSHOT_AGE_MS)) {
      await this.store.clear();
      return null;
    }
    return stored;
  }

  /** Dernier instantané valide quel que soit le propriétaire (serveur injoignable dès le démarrage). */
  async readAny(): Promise<StoredSnapshot | null> {
    const stored = await this.store.load();
    if (!stored) return null;
    const age = this.now().getTime() - Date.parse(stored.meta.fetchedAt);
    if (!(age <= MAX_SNAPSHOT_AGE_MS)) {
      await this.store.clear();
      return null;
    }
    return stored;
  }

  /** Enregistre un instantané ; effacement préalable si l'utilisateur ou l'instance change. */
  async write(
    userId: number,
    snapshot: OfflineSnapshot,
    extra: { etag?: string | null; displayName?: string } = {},
  ): Promise<StoredSnapshot> {
    const current = await this.store.load();
    if (
      current &&
      (current.meta.userId !== userId || current.meta.instanceId !== snapshot.instanceId)
    )
      await this.store.clear();
    const record: StoredSnapshot = {
      snapshot,
      meta: {
        userId,
        instanceId: snapshot.instanceId,
        fetchedAt: snapshot.generatedAt,
        ...(extra.etag ? { etag: extra.etag } : {}),
        ...(extra.displayName ? { displayName: extra.displayName } : {}),
      },
    };
    await this.store.save(record);
    return record;
  }

  /** 304 : contenu inchangé, l'instantané reste valable ; sa date de fraîcheur est renouvelée. */
  async touch(record: StoredSnapshot, displayName?: string): Promise<StoredSnapshot> {
    const renewed: StoredSnapshot = {
      snapshot: record.snapshot,
      meta: {
        ...record.meta,
        fetchedAt: this.now().toISOString(),
        ...(displayName ? { displayName } : {}),
      },
    };
    await this.store.save(renewed);
    return renewed;
  }

  clear(): Promise<void> {
    return this.store.clear();
  }
}

export type RefreshResult =
  | { status: 'updated'; record: StoredSnapshot }
  | { status: 'unchanged'; record: StoredSnapshot }
  | { status: 'disabled' };

/** Récupère l'instantané du serveur, le valide, le stocke. */
export async function refreshSnapshot(
  client: Pick<ApiClient, 'callConditional'>,
  cache: OfflineCache,
  userId: number,
  displayName?: string,
): Promise<RefreshResult> {
  const current = await cache.read(userId);
  let raw: unknown;
  let etag: string | null = null;
  try {
    const res = await client.callConditional('offlineSnapshot', current?.meta.etag ?? null);
    if (res.notModified) {
      // 304 sans cache local lisible est impossible (aucun If-None-Match envoyé) : on réessaie à vide.
      if (!current) throw new ApiError('UNEXPECTED_RESPONSE', 304);
      return { status: 'unchanged', record: await cache.touch(current, displayName) };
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
  return {
    status: 'updated',
    record: await cache.write(userId, parsed.data, { etag, displayName }),
  };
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
 * dernier instantané valide du poste. Rôle « utilisateur » (aucun écran d'administration) et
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
      username: '',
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
