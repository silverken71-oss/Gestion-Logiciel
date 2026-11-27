import type { ReactElement, ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { Banner } from '../design/components/Banner.js';
import { Button } from '../design/components/Button.js';
import { LoadingState } from '../design/components/LoadingState.js';
import { OfflineUnlockScreen } from '../offline/OfflineUnlockScreen.js';
import { useSession } from '../session/session-context.js';
import { AuthLayout } from './AuthLayout.js';

/** Chemin de retour accepté après connexion : interne à l'application uniquement. */
export function safeReturnPath(value: unknown): string {
  if (typeof value !== 'string') return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  if (/^\/(connexion|installation)(\/|$|\?)/.test(value)) return '/';
  return value;
}

function BootScreen(): ReactElement {
  const { state, retry } = useSession();
  if (state.status === 'offline-locked') {
    return <OfflineUnlockScreen username={state.username} fetchedAt={state.fetchedAt} />;
  }
  if (state.status === 'unreachable') {
    return (
      <AuthLayout title="Serveur injoignable">
        <Banner tone="danger" title="Impossible de joindre le serveur du cabinet">
          <p>{state.error.message}</p>
        </Banner>
        <Button icon="history" onClick={retry}>
          Réessayer
        </Button>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title="Gestion du stock">
      <LoadingState label="Connexion au serveur…" />
    </AuthLayout>
  );
}

/**
 * Écrans connectés : installation à faire → /installation ; anonyme → /connexion (avec retour) ;
 * changement de mot de passe exigé → /mot-de-passe. L'UI ne fait que guider : le serveur
 * applique seul le contrôle d'accès (§5.5).
 */
export function RequireAuth({ children }: { children: ReactNode }): ReactElement {
  const { state } = useSession();
  const location = useLocation();
  if (
    state.status === 'loading' ||
    state.status === 'unreachable' ||
    state.status === 'offline-locked'
  ) {
    return <BootScreen />;
  }
  if (state.status === 'needs-setup') return <Navigate to="/installation" replace />;
  if (state.status === 'anonymous') {
    const from = `${location.pathname}${location.search}`;
    return (
      <Navigate
        to="/connexion"
        replace
        state={{ from: safeReturnPath(from), reason: state.endedReason }}
      />
    );
  }
  if (state.me.user.mustChangePassword && location.pathname !== '/mot-de-passe') {
    return <Navigate to="/mot-de-passe" replace />;
  }
  return <>{children}</>;
}

/** Écrans d'administration : un utilisateur non admin voit une page explicative. */
export function RequireAdmin({ children }: { children: ReactNode }): ReactElement {
  const { user } = useSession();
  if (user?.role !== 'admin') {
    return (
      <Banner tone="warning" title="Accès réservé aux administrateurs">
        <p>Demandez à un administrateur du cabinet si vous avez besoin de cet écran.</p>
      </Banner>
    );
  }
  return <>{children}</>;
}

/** Écrans publics (connexion) : un utilisateur déjà connecté est renvoyé à l'accueil. */
export function PublicOnly({ children }: { children: ReactNode }): ReactElement {
  const { state } = useSession();
  const location = useLocation();
  if (
    state.status === 'loading' ||
    state.status === 'unreachable' ||
    state.status === 'offline-locked'
  ) {
    return <BootScreen />;
  }
  if (state.status === 'needs-setup') return <Navigate to="/installation" replace />;
  if (state.status === 'authenticated') {
    // Juste après la connexion : retour à la page demandée avant la redirection.
    const from = (location.state as { from?: unknown } | null)?.from;
    const target = state.me.user.mustChangePassword ? '/mot-de-passe' : safeReturnPath(from);
    return <Navigate to={target} replace />;
  }
  return <>{children}</>;
}
