import { lazy, Suspense, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { Route, Routes } from 'react-router';
import { AppShell } from './app/AppShell.js';
import { PublicOnly, RequireAdmin, RequireAuth } from './app/guards.js';
import { NotFoundPage } from './app/pages/NotFoundPage.js';
import { LoadingState } from './design/components/LoadingState.js';
import { DashboardPage } from './features/dashboard/DashboardPage.js';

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

// Écrans métier (WP9)
const EntryPage = lazyNamed(() => import('./features/stock/EntryPage.js'), 'EntryPage');
const ExitPage = lazyNamed(() => import('./features/stock/ExitPage.js'), 'ExitPage');
const TransferPage = lazyNamed(() => import('./features/stock/TransferPage.js'), 'TransferPage');
const ScanPage = lazyNamed(() => import('./features/stock/ScanPage.js'), 'ScanPage');
const LotsPage = lazyNamed(() => import('./features/stock/LotsPage.js'), 'LotsPage');
const AlertsPage = lazyNamed(() => import('./features/alerts/AlertsPage.js'), 'AlertsPage');
const ProductsPage = lazyNamed(() => import('./features/products/ProductsPage.js'), 'ProductsPage');
const ProductDetailPage = lazyNamed(
  () => import('./features/products/ProductDetailPage.js'),
  'ProductDetailPage',
);
const ProductFormPage = lazyNamed(
  () => import('./features/products/ProductFormPage.js'),
  'ProductFormPage',
);
const InventoriesPage = lazyNamed(
  () => import('./features/inventories/InventoriesPage.js'),
  'InventoriesPage',
);
const InventoryDetailPage = lazyNamed(
  () => import('./features/inventories/InventoryDetailPage.js'),
  'InventoryDetailPage',
);
const KitsPage = lazyNamed(() => import('./features/kits/KitsPage.js'), 'KitsPage');
const KitDetailPage = lazyNamed(() => import('./features/kits/KitDetailPage.js'), 'KitDetailPage');
const OrdersPage = lazyNamed(() => import('./features/orders/OrdersPage.js'), 'OrdersPage');
const MovementsPage = lazyNamed(
  () => import('./features/movements/MovementsPage.js'),
  'MovementsPage',
);
const ExportsPage = lazyNamed(() => import('./features/exports/ExportsPage.js'), 'ExportsPage');

// Administration
const UsersPage = lazyNamed(() => import('./features/admin/UsersPage.js'), 'UsersPage');
const CategoriesPage = lazyNamed(
  () => import('./features/admin/CategoriesPage.js'),
  'CategoriesPage',
);
const LocationsPage = lazyNamed(() => import('./features/admin/LocationsPage.js'), 'LocationsPage');
const ImportPage = lazyNamed(() => import('./features/admin/ImportPage.js'), 'ImportPage');
const SettingsPage = lazyNamed(() => import('./features/admin/SettingsPage.js'), 'SettingsPage');
const EmailPage = lazyNamed(() => import('./features/admin/EmailPage.js'), 'EmailPage');
const BackupsPage = lazyNamed(() => import('./features/admin/BackupsPage.js'), 'BackupsPage');
const AuditPage = lazyNamed(() => import('./features/admin/AuditPage.js'), 'AuditPage');
const SystemPage = lazyNamed(() => import('./features/admin/SystemPage.js'), 'SystemPage');

const fallback = <LoadingState />;

const ADMIN_ROUTES: ReadonlyArray<[string, ComponentType]> = [
  ['/admin/utilisateurs', UsersPage],
  ['/admin/categories', CategoriesPage],
  ['/admin/emplacements', LocationsPage],
  ['/admin/import', ImportPage],
  ['/admin/parametres', SettingsPage],
  ['/admin/email', EmailPage],
  ['/admin/sauvegardes', BackupsPage],
  ['/admin/audit', AuditPage],
  ['/admin/systeme', SystemPage],
];

function screen(Component: ComponentType): ReactNode {
  return <Component />;
}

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
          <Route index element={<DashboardPage />} />
          <Route path="/mot-de-passe" element={<ChangePasswordPage />} />
          <Route path="/compte" element={<AccountPage />} />
          <Route path="/aide" element={<HelpPage />} />

          <Route path="/entree" element={screen(EntryPage)} />
          <Route path="/sortie" element={screen(ExitPage)} />
          <Route path="/transfert" element={screen(TransferPage)} />
          <Route path="/scanner" element={screen(ScanPage)} />
          <Route path="/alertes" element={screen(AlertsPage)} />
          <Route path="/produits" element={screen(ProductsPage)} />
          <Route path="/produits/nouveau" element={screen(ProductFormPage)} />
          <Route path="/produits/:id" element={screen(ProductDetailPage)} />
          <Route path="/produits/:id/modifier" element={screen(ProductFormPage)} />
          <Route path="/lots" element={screen(LotsPage)} />
          <Route path="/inventaires" element={screen(InventoriesPage)} />
          <Route path="/inventaires/:id" element={screen(InventoryDetailPage)} />
          <Route path="/trousses" element={screen(KitsPage)} />
          <Route path="/trousses/:id" element={screen(KitDetailPage)} />
          <Route path="/a-commander" element={screen(OrdersPage)} />
          <Route path="/mouvements" element={screen(MovementsPage)} />
          <Route path="/exports" element={screen(ExportsPage)} />

          {ADMIN_ROUTES.map(([path, Component]) => (
            <Route
              key={path}
              path={path}
              element={<RequireAdmin>{screen(Component)}</RequireAdmin>}
            />
          ))}
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
