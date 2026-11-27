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
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../api/api-context.js';
import { ApiError } from '../api/errors.js';
import { OfflineCache, offlineIdentity, OFFLINE_CSRF_MARKER } from '../offline/sync.js';
import { createDefaultStore } from '../offline/store.js';
import { ActivityTracker } from './activity.js';
import { emitSessionEnded, type SessionEndReason } from './session-events.js';

export type Me = RouteResponse<'me'>;
export type SessionUser = Me['user'];

export type SessionState =
  | { status: 'loading' }
  | { status: 'needs-setup' }
  | { status: 'unreachable'; error: ApiError }
  | { status: 'anonymous'; endedReason?: SessionEndReason }
  /** Serveur injoignable, cache hors ligne chiffré présent : mot de passe requis (RT2-01). */
  | { status: 'offline-locked'; username: string; fetchedAt: string }
  | { status: 'authenticated'; me: Me };

export interface SessionApi {
  state: SessionState;
  /** Utilisateur connecté (raccourci), sinon `null`. */
  user: SessionUser | null;
  login: (username: string, password: string) => Promise<Me>;
  logout: () => Promise<void>;
  /** Recharge `/auth/me` (« Rester connecté », après changement de mot de passe). */
  refresh: () => Promise<Me | null>;
  /** Relance la détection initiale (serveur injoignable → « Réessayer »). */
  retry: () => void;
  /** Fin locale de session (expiration détectée par le minuteur d'inactivité). */
  expire: () => void;
  /**
   * Déverrouille la consultation hors ligne (mot de passe vérifié localement par déchiffrement).
   * Rejette avec `OfflineUnlockError` (identifiants refusés, délai d'attente, cache effacé).
   */
  unlockOffline: (username: string, password: string) => Promise<void>;
  /** Session en ligne sans clé (rechargement) et serveur perdu : vers l'écran de déverrouillage. */
  requestOfflineUnlock: () => Promise<void>;
  /** Cache hors ligne chiffré du poste, partagé avec `OfflineProvider` (clé en mémoire). */
  offlineCache: OfflineCache;
  activity: ActivityTracker;
}

const SessionContext = createContext<SessionApi | null>(null);

export interface SessionProviderProps {
  children: ReactNode;
  activity?: ActivityTracker;
  /** Cache hors ligne (tests) ; par défaut IndexedDB chiffré. */
  offlineCache?: OfflineCache;
}

/**
 * Source unique de l'état de session côté client : installation requise, anonyme, connecté.
 * Le serveur reste seul juge (sessions serveur, §5.3) ; ce contexte ne fait que refléter ses
 * réponses et réagir aux 401.
 */
export function SessionProvider({
  children,
  activity: activityProp,
  offlineCache: offlineCacheProp,
}: SessionProviderProps): ReactElement {
  const client = useApi();
  const cacheRef = useRef<OfflineCache | null>(offlineCacheProp ?? null);
  cacheRef.current ??= new OfflineCache({ store: createDefaultStore() });
  const offlineCache = cacheRef.current;
  const [state, setState] = useState<SessionState>({ status: 'loading' });
  const [bootNonce, setBootNonce] = useState(0);
  const activityRef = useRef<ActivityTracker | null>(activityProp ?? null);
  activityRef.current ??= new ActivityTracker();
  const activity = activityRef.current;
  const stateRef = useRef(state);
  stateRef.current = state;

  const end = useCallback(
    (reason: SessionEndReason) => {
      client.setCsrfToken(null);
      setState({ status: 'anonymous', endedReason: reason });
      emitSessionEnded(reason);
    },
    [client],
  );

  // Serveur injoignable dès l'ouverture : écran de déverrouillage si un cache chiffré existe.
  const lockedState = useCallback(async (): Promise<SessionState | null> => {
    try {
      const info = await offlineCache.lockedInfo();
      return info
        ? { status: 'offline-locked', username: info.username, fetchedAt: info.fetchedAt }
        : null;
    } catch {
      return null;
    }
  }, [offlineCache]);

  // Détection initiale : installation à faire ? session existante ?
  useEffect(() => {
    let cancelled = false;
    const boot = async (): Promise<void> => {
      try {
        const setup = await client.call('setupStatus');
        if (cancelled) return;
        if (setup.needsSetup) return setState({ status: 'needs-setup' });
        const me = await client.call('me');
        if (!cancelled) {
          activity.touch();
          setState({ status: 'authenticated', me });
        }
      } catch (e: unknown) {
        if (cancelled) return;
        if (e instanceof ApiError && e.status === 401) {
          offlineCache.lock();
          setState({ status: 'anonymous' });
          return;
        }
        const locked =
          e instanceof ApiError && e.code === 'NETWORK_ERROR' ? await lockedState() : null;
        if (cancelled) return;
        if (locked) setState(locked);
        else
          setState({
            status: 'unreachable',
            error: e instanceof ApiError ? e : new ApiError('UNEXPECTED_RESPONSE', 0),
          });
      }
    };
    void boot();
    return () => {
      cancelled = true;
    };
  }, [client, activity, bootNonce, lockedState, offlineCache]);

  // Réactions globales du client d'API.
  useEffect(() => {
    const offUnauthorized = client.onUnauthorized((error) => {
      if (stateRef.current.status !== 'authenticated') return;
      end(error.code === 'SESSION_EXPIRED' ? 'expired' : 'revoked');
    });
    const offActivity = client.onActivity(() => activity.touch());
    return () => {
      offUnauthorized();
      offActivity();
    };
  }, [client, activity, end]);

  const refresh = useCallback(async (): Promise<Me | null> => {
    try {
      const me = await client.call('me');
      setState({ status: 'authenticated', me });
      return me;
    } catch (e: unknown) {
      if (e instanceof ApiError && e.status === 401) return null;
      throw e;
    }
  }, [client]);

  const login = useCallback(
    async (username: string, password: string): Promise<Me> => {
      await client.call('login', { body: { username, password } });
      const me = await client.call('me');
      // Mot de passe utilisé une seule fois, en mémoire, pour dériver la clé du cache hors ligne.
      await offlineCache.unlockForUser(me.user, password).catch(() => offlineCache.lock());
      activity.touch();
      setState({ status: 'authenticated', me });
      return me;
    },
    [client, activity, offlineCache],
  );

  const unlockOffline = useCallback(
    async (username: string, password: string): Promise<void> => {
      const record = await offlineCache.unlock(username, password);
      client.setCsrfToken(null);
      setState({ status: 'authenticated', me: offlineIdentity(record) });
    },
    [client, offlineCache],
  );

  const requestOfflineUnlock = useCallback(async (): Promise<void> => {
    const locked = await lockedState();
    if (locked) setState(locked);
  }, [lockedState]);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await client.call('logout');
    } catch {
      // Déconnexion locale quoi qu'il arrive (session peut-être déjà expirée côté serveur).
    }
    end('logout');
  }, [client, end]);

  const expire = useCallback(() => end('expired'), [end]);
  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setBootNonce((n) => n + 1);
  }, []);

  const value = useMemo<SessionApi>(
    () => ({
      state,
      user: state.status === 'authenticated' ? state.me.user : null,
      login,
      logout,
      refresh,
      retry,
      expire,
      unlockOffline,
      requestOfflineUnlock,
      offlineCache,
      activity,
    }),
    [
      state,
      login,
      logout,
      refresh,
      retry,
      expire,
      unlockOffline,
      requestOfflineUnlock,
      offlineCache,
      activity,
    ],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionApi {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession doit être utilisé dans <SessionProvider>');
  return ctx;
}

/** Utilisateur connecté (à n'utiliser que sous une route protégée). */
/** Session ouverte hors ligne (serveur injoignable à l'ouverture) : lecture seule. */
export function isOfflineSession(state: SessionState): boolean {
  return state.status === 'authenticated' && state.me.csrfToken === OFFLINE_CSRF_MARKER;
}

export function useCurrentUser(): Me {
  const { state } = useSession();
  if (state.status !== 'authenticated') throw new Error('Aucune session active');
  return state.me;
}
