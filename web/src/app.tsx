import type { ReactElement, ReactNode } from 'react';
import { ApiProvider } from './api/api-context.js';
import { api, type ApiClient } from './api/client.js';
import { BrowserRouter } from 'react-router';
import { ErrorBoundary } from './app/ErrorBoundary.js';
import { OfflineProvider } from './offline/OfflineProvider.js';
import { ToastProvider } from './design/components/Toast.js';
import { AppRoutes } from './router.js';
import { SessionProvider } from './session/session-context.js';

/** Racine de l'application : erreurs, session, notifications, routes. */
export function App({ client = api }: { client?: ApiClient }): ReactElement {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AppProviders client={client}>
          <AppRoutes />
        </AppProviders>
      </BrowserRouter>
    </ErrorBoundary>
  );
}

/** Fournisseurs communs (réutilisés par les tests avec un routeur en mémoire). */
export function AppProviders({
  client,
  children,
}: {
  client: ApiClient;
  children: ReactNode;
}): ReactElement {
  return (
    <ApiProvider client={client}>
      <SessionProvider>
        <OfflineProvider>
          <ToastProvider>{children}</ToastProvider>
        </OfflineProvider>
      </SessionProvider>
    </ApiProvider>
  );
}
