/**
 * Événements de fin de session, pour les modules qui gardent un état local (WP12 hors ligne :
 * effacement d'IndexedDB à la déconnexion explicite ou sur session révoquée, §5.13).
 *
 * - `logout` : déconnexion explicite ;
 * - `revoked` : 401 `UNAUTHENTICATED` (session révoquée par l'admin, mot de passe changé ailleurs) ;
 * - `expired` : inactivité ou durée absolue atteinte (ne pas effacer le cache hors ligne).
 */
export type SessionEndReason = 'logout' | 'revoked' | 'expired';

type Listener = (reason: SessionEndReason) => void;
const listeners = new Set<Listener>();

export function onSessionEnded(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emitSessionEnded(reason: SessionEndReason): void {
  for (const fn of listeners) {
    try {
      fn(reason);
    } catch (e: unknown) {
      console.error(e);
    }
  }
}
