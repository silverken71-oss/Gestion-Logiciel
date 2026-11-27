import { lazy, Suspense, type ComponentType, type ReactElement } from 'react';
import { Route, Routes } from 'react-router';
import { AppShell } from './app/AppShell.js';
import { PublicOnly, RequireAdmin, RequireAuth } from './app/guards.js';
import { NAV_GROUPS } from './app/navigation.js';
import { ComingSoonPage } from './app/pages/ComingSoonPage.js';
import { HomePage } from './app/pages/HomePage.js';
import { NotFoundPage } from './app/pages/NotFoundPage.js';
import { LoadingState } from './design/components/LoadingState.js';

/** Chargement à la demande : chaque écran est un fichier JS séparé (paquet initial réduit). */
function lazyNamed<M extends Record<string, unknown>, K extends keyof M>(
  load: () => Promise<M>,
  name: K,
): ComponentType {
  return lazy(async () => ({ default: (await load())[name] as ComponentType }));
}

const LoginPage = lazyNamed(() => import('./features/auth/LoginPage.js'), 'LoginPage');
const ChangePasswordPage = lazyNamed(
  () => import('./features/auth/ChangePasswordPage.js'),
  'ChangePasswordPage',
);
const SetupWizard = lazyNamed(() => import('./features/setup/SetupWizard.js'), 'SetupWizard');
const AccountPage = lazyNamed(() => import('./features/account/AccountPage.js'), 'AccountPage');
const HelpPage = lazyNamed(() => import('./features/help/HelpPage.js'), 'HelpPage');
const ComponentCatalog = lazyNamed(
  () => import('./design/catalog/ComponentCatalog.js'),
  'ComponentCatalog',
);

/**
 * Écrans métier encore à livrer (WP9…) : affichés « en préparation ». Pour brancher un écran,
 * ajoutez sa route ci-dessous (avant le `*`) ; elle prend le pas sur ce repli.
 */
const IMPLEMENTED = new Set(['/']);
const pendingScreens = NAV_GROUPS.flatMap((g) => g.items).filter((i) => !IMPLEMENTED.has(i.to));

const fallback = <LoadingState />;

export function AppRoutes(): ReactElement {
  return (
    <Suspense fallback={fallback}>
      <Routes>
        <Route path="/installation" element={<SetupWizard />} />
        <Route
          path="/connexion"
          element={
            <PublicOnly>
              <LoginPage />
            </PublicOnly>
          }
        />
        <Route path="/composants" element={<ComponentCatalog />} />
        <Route
          element={
            <RequireAuth>
              <AppShell />
            </RequireAuth>
          }
        >
          <Route index element={<HomePage />} />
          <Route path="/mot-de-passe" element={<ChangePasswordPage />} />
          <Route path="/compte" element={<AccountPage />} />
          <Route path="/aide" element={<HelpPage />} />
          {pendingScreens.map((item) => (
            <Route
              key={item.to}
              path={item.to}
              element={
                item.adminOnly ? (
                  <RequireAdmin>
                    <ComingSoonPage title={item.label} />
                  </RequireAdmin>
                ) : (
                  <ComingSoonPage title={item.label} />
                )
              }
            />
          ))}
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
