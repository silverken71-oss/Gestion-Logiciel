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
import { createDefaultStore, type StoredSnapshot } from './store.js';
import { OfflineCache, refreshSnapshot, startSyncScheduler } from './sync.js';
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
  /** Force un rafraîchissement (à appeler après une écriture réussie). */
  refresh: () => Promise<void>;
}

const IDLE: OfflineApi = {
  mode: 'online',
  record: null,
  lookup: null,
  alerts: [],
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
 * Orchestration hors ligne : instantané rafraîchi à la connexion, toutes les 5 min et au retour de
 * visibilité ; bascule hors ligne sur échec réseau ; effacement à la déconnexion explicite et à la
 * révocation (pas à l'expiration par inactivité, §5.13).
 */
export function OfflineProvider({
  children,
  cache: cacheProp,
  monitor: monitorProp,
}: OfflineProviderProps): ReactElement {
  const client = useApi();
  const { state, retry } = useSession();
  const cacheRef = useRef<OfflineCache | null>(cacheProp ?? null);
  cacheRef.current ??= new OfflineCache({ store: createDefaultStore() });
  const cache = cacheRef.current;
  const monitorRef = useRef<ConnectivityMonitor | null>(monitorProp ?? null);
  monitorRef.current ??= new ConnectivityMonitor();
  const monitor = monitorRef.current;

  const [mode, setMode] = useState<ConnectivityState>(monitor.state);
  const [record, setRecord] = useState<StoredSnapshot | null>(null);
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

  // Effacement à la déconnexion explicite et à la révocation (pas à l'expiration).
  useEffect(
    () =>
      onSessionEnded((reason) => {
        if (reason === 'logout' || reason === 'revoked') {
          void cache.clear();
          setRecord(null);
        }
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
    if (mode !== 'offline') {
      setRecord(null);
      return;
    }
    let cancelled = false;
    setNow(new Date());
    const load = async (): Promise<void> => {
      const r = userId === null ? await cache.readAny() : await cache.read(userId);
      if (!cancelled) setRecord(r);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [mode, cache, userId]);

  const value = useMemo<OfflineApi>(() => {
    if (mode === 'online' || !record) {
      return { ...IDLE, mode, refresh };
    }
    return {
      mode,
      record,
      lookup: createLocalLookup(record.snapshot, now),
      alerts: computeLocalAlerts(record.snapshot, now),
      refresh,
    };
  }, [mode, record, now, refresh]);

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}
