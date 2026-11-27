import type { ReactElement } from 'react';
import { BrowserRouter } from 'react-router';
import { ErrorBoundary } from './app/ErrorBoundary.js';
import { ToastProvider } from './design/components/Toast.js';
import { AppRoutes } from './router.js';
import { SessionProvider } from './session/session-context.js';

/** Racine de l'application : erreurs, session, notifications, routes. */
export function App(): ReactElement {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <SessionProvider>
          <ToastProvider>
            <AppRoutes />
          </ToastProvider>
        </SessionProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
