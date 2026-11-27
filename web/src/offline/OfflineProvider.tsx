import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useApi } from '../api/api-context.js';
import { onSessionEnded } from '../session/session-events.js';
import { isOfflineSession, useSession } from '../session/session-context.js';
import { ConnectivityMonitor, type ConnectivityState } from './connectivity.js';
import { computeLocalAlerts, createLocalLookup, type LocalLookup } from './local-lookup.js';
import type { StoredSnapshot } from './store.js';
import { refreshSnapshot, startSyncScheduler, type OfflineCache } from './sync.js';
import type { DesiredAlert } from '@gestion-stock/shared/domain/alert-rules';

export const WRITE_DISABLED_REASON =
  'Action indisponible hors ligne : le serveur ne répond pas. Les données affichées sont en lecture seule.';

export interface OfflineApi {
  mode: ConnectivityState;
  /** Dernier instantané relisible (hors ligne uniquement), sinon `null`. */
  record: StoredSnapshot | null;
  /** Recherche, scan et fiches produit sur l'instantané (hors ligne uniquement). */
  lookup: LocalLookup | null;
  /** Alertes recalculées sur ce poste à la date du jour (hors ligne uniquement). */
  alerts: DesiredAlert[];
  /** Hors ligne, cache chiffré de cet utilisateur présent mais clé absente (après rechargement). */
  locked: boolean;
  /** Force un rafraîchissement (à appeler après une écriture réussie). */
  refresh: () => Promise<void>;
}

const IDLE: OfflineApi = {
  mode: 'online',
  record: null,
  lookup: null,
  alerts: [],
  locked: false,
  refresh: () => Promise.resolve(),
};

const OfflineContext = createContext<OfflineApi>(IDLE);

export function useOffline(): OfflineApi {
  return useContext(OfflineContext);
}

/**
 * Garde d'écriture : aucune écriture hors ligne (§5.13). À appliquer aux boutons d'action :
 * `<Button disabled={guard.disabled} title={guard.reason}>`, avec le motif affiché en clair.
 */
export function useWriteGuard(): { disabled: boolean; reason: string | undefined } {
  const { mode } = useOffline();
  return mode === 'offline'
    ? { disabled: true, reason: WRITE_DISABLED_REASON }
    : { disabled: false, reason: undefined };
}

export interface OfflineProviderProps {
  children: ReactNode;
  cache?: OfflineCache;
  monitor?: ConnectivityMonitor;
}

/**
 * Orchestration hors ligne : instantané rafraîchi (chiffré) à la connexion, toutes les 5 min et au
 * retour de visibilité ; bascule hors ligne sur échec réseau ; effacement à la déconnexion
 * explicite et à la révocation ; à l'expiration par inactivité, la clé est oubliée et le cache
 * reste chiffré (§5.13, RT2-01).
 */
export function OfflineProvider({
  children,
  cache: cacheProp,
  monitor: monitorProp,
}: OfflineProviderProps): ReactElement {
  const client = useApi();
  const { state, retry, offlineCache } = useSession();
  const cache: OfflineCache = cacheProp ?? offlineCache;
  const monitorRef = useRef<ConnectivityMonitor | null>(monitorProp ?? null);
  monitorRef.current ??= new ConnectivityMonitor();
  const monitor = monitorRef.current;

  const [mode, setMode] = useState<ConnectivityState>(monitor.state);
  const [record, setRecord] = useState<StoredSnapshot | null>(null);
  const [locked, setLocked] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const userId = state.status === 'authenticated' ? state.me.user.id : null;
  const displayName = state.status === 'authenticated' ? state.me.user.displayName : undefined;
  const offlineSession = isOfflineSession(state);
  const enabled = state.status === 'authenticated' ? state.me.publicSettings.offlineEnabled : true;
  const canSync = userId !== null && enabled && !offlineSession;

  // Session ouverte hors ligne : dès que le serveur répond, on rétablit la vraie session.
  useEffect(() => {
    if (offlineSession && mode === 'online') retry();
  }, [offlineSession, mode, retry]);

  useEffect(() => monitor.subscribe(setMode), [monitor]);
  useEffect(() => {
    const offFailure = client.onNetworkFailure(() => monitor.reportFailure());
    const offOk = client.onActivity(() => monitor.reportSuccess());
    const onBrowserOnline = (): void => void monitor.check();
    const onBrowserOffline = (): void => monitor.reportFailure();
    window.addEventListener('online', onBrowserOnline);
    window.addEventListener('offline', onBrowserOffline);
    if (!navigator.onLine) monitor.reportFailure();
    return () => {
      offFailure();
      offOk();
      window.removeEventListener('online', onBrowserOnline);
      window.removeEventListener('offline', onBrowserOffline);
    };
  }, [client, monitor]);

  // Effacement à la déconnexion explicite et à la révocation ; expiration : clé oubliée seulement.
  useEffect(
    () =>
      onSessionEnded((reason) => {
        if (reason === 'logout' || reason === 'revoked') void cache.clear();
        else cache.lock();
        setRecord(null);
      }),
    [cache],
  );

  const refresh = useCallback(async (): Promise<void> => {
    if (userId === null) return;
    if (!enabled) {
      await cache.clear();
      return;
    }
    await refreshSnapshot(client, cache, userId, displayName);
  }, [client, cache, userId, enabled, displayName]);

  useEffect(() => {
    if (userId !== null && !enabled) void cache.clear();
  }, [cache, userId, enabled]);

  // Rafraîchissement : à la connexion, au retour en ligne, toutes les 5 min, à la visibilité.
  useEffect(() => {
    if (!canSync || mode === 'offline') return;
    void refresh().catch(() => undefined);
    return startSyncScheduler({ refresh });
  }, [canSync, mode, refresh]);

  // Lecture du cache dès que l'on est hors ligne.
  useEffect(() => {
    if (mode !== 'offline' || userId === null) {
      setRecord(null);
      setLocked(false);
      return;
    }
    let cancelled = false;
    setNow(new Date());
    const load = async (): Promise<void> => {
      const r = await cache.read(userId);
      const info = r ? null : await cache.lockedInfo();
      if (cancelled) return;
      setRecord(r);
      setLocked(info?.userId === userId);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [mode, cache, userId]);

  const value = useMemo<OfflineApi>(() => {
    if (mode === 'online' || !record) {
      return { ...IDLE, mode, refresh, locked: mode === 'offline' && locked };
    }
    return {
      mode,
      record,
      locked: false,
      lookup: createLocalLookup(record.snapshot, now),
      alerts: computeLocalAlerts(record.snapshot, now),
      refresh,
    };
  }, [mode, record, now, refresh, locked]);

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}
