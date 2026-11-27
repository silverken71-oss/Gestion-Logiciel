/**
 * Table d'exécution légère des routes : méthode, chemin, accès, nature du corps.
 *
 * Pourquoi un double de `shared/contracts/routes.ts` ? Le contrat importe TOUS les schémas zod ;
 * l'embarquer dans le paquet initial du navigateur coûterait plusieurs dizaines de Kio pour rien
 * (le serveur valide déjà tout). Les types viennent du contrat (`import type`, effacés à la
 * compilation) et la cohérence est garantie :
 * - à la compilation : présence de chaque route et méthode (`satisfies` ci-dessous) ;
 * - par le test `route-table.test.ts` : chemins, accès, nature du corps et routes « fichier ».
 */
import type { Access, BodyKind, HttpMethod, RouteName, Routes } from '@gestion-stock/shared';

export interface RouteEntry {
  readonly method: HttpMethod;
  readonly path: string;
  readonly access: Access;
  readonly bodyKind?: BodyKind;
  /** Réponse fichier (`FilePayload`) : à récupérer avec `api.download`. */
  readonly file?: true;
}

type Table = { readonly [K in RouteName]: RouteEntry & { readonly method: Routes[K]['method'] } };

export const ROUTE_TABLE = {
  health: { method: 'GET', path: '/api/v1/health', access: 'public' },
  caCertificate: { method: 'GET', path: '/ca.crt', access: 'public', file: true },
  setupStatus: { method: 'GET', path: '/api/v1/setup/status', access: 'public' },
  setup: { method: 'POST', path: '/api/v1/setup', access: 'public' },
  login: { method: 'POST', path: '/api/v1/auth/login', access: 'public' },
  logout: { method: 'POST', path: '/api/v1/auth/logout', access: 'auth' },
  me: { method: 'GET', path: '/api/v1/auth/me', access: 'auth' },
  changePassword: { method: 'POST', path: '/api/v1/auth/password', access: 'auth' },
  listUsers: { method: 'GET', path: '/api/v1/users', access: 'admin' },
  createUser: { method: 'POST', path: '/api/v1/users', access: 'admin' },
  updateUser: { method: 'PATCH', path: '/api/v1/users/:id', access: 'admin' },
  resetUserPassword: { method: 'POST', path: '/api/v1/users/:id/reset-password', access: 'admin' },
  unlockUser: { method: 'POST', path: '/api/v1/users/:id/unlock', access: 'admin' },
  anonymizeUser: { method: 'POST', path: '/api/v1/users/:id/anonymize', access: 'admin' },
  exportUser: { method: 'GET', path: '/api/v1/users/:id/export', access: 'admin' },
  listCategories: { method: 'GET', path: '/api/v1/categories', access: 'auth' },
  createCategory: { method: 'POST', path: '/api/v1/categories', access: 'admin' },
  updateCategory: { method: 'PATCH', path: '/api/v1/categories/:id', access: 'admin' },
  listLocations: { method: 'GET', path: '/api/v1/locations', access: 'auth' },
  createLocation: { method: 'POST', path: '/api/v1/locations', access: 'admin' },
  updateLocation: { method: 'PATCH', path: '/api/v1/locations/:id', access: 'admin' },
  listProducts: { method: 'GET', path: '/api/v1/products', access: 'auth' },
  getProduct: { method: 'GET', path: '/api/v1/products/:id', access: 'auth' },
  createProduct: { method: 'POST', path: '/api/v1/products', access: 'auth' },
  updateProduct: { method: 'PATCH', path: '/api/v1/products/:id', access: 'auth' },
  archiveProduct: { method: 'POST', path: '/api/v1/products/:id/archive', access: 'admin' },
  unarchiveProduct: { method: 'POST', path: '/api/v1/products/:id/unarchive', access: 'admin' },
  addBarcode: { method: 'POST', path: '/api/v1/products/:id/barcodes', access: 'auth' },
  removeBarcode: {
    method: 'DELETE',
    path: '/api/v1/products/:id/barcodes/:barcodeId',
    access: 'admin',
  },
  resolveScan: { method: 'POST', path: '/api/v1/scan/resolve', access: 'auth' },
  listStock: { method: 'GET', path: '/api/v1/stock', access: 'auth' },
  orderSuggestions: { method: 'GET', path: '/api/v1/orders/suggestions', access: 'auth' },
  createEntries: { method: 'POST', path: '/api/v1/movements/entries', access: 'auth' },
  previewExit: { method: 'POST', path: '/api/v1/movements/exits/preview', access: 'auth' },
  createExit: { method: 'POST', path: '/api/v1/movements/exits', access: 'auth' },
  createTransfer: { method: 'POST', path: '/api/v1/movements/transfers', access: 'auth' },
  createAdjustment: { method: 'POST', path: '/api/v1/movements/adjustments', access: 'admin' },
  cancelMovement: { method: 'POST', path: '/api/v1/movements/:id/cancel', access: 'auth' },
  listMovements: { method: 'GET', path: '/api/v1/movements', access: 'auth' },
  createInventory: { method: 'POST', path: '/api/v1/inventories', access: 'auth' },
  listInventories: { method: 'GET', path: '/api/v1/inventories', access: 'auth' },
  getInventory: { method: 'GET', path: '/api/v1/inventories/:id', access: 'auth' },
  putInventoryLine: { method: 'PUT', path: '/api/v1/inventories/:id/lines', access: 'auth' },
  validateInventory: { method: 'POST', path: '/api/v1/inventories/:id/validate', access: 'auth' },
  cancelInventory: { method: 'POST', path: '/api/v1/inventories/:id/cancel', access: 'auth' },
  getKitItems: { method: 'GET', path: '/api/v1/locations/:id/kit-items', access: 'auth' },
  putKitItems: { method: 'PUT', path: '/api/v1/locations/:id/kit-items', access: 'admin' },
  prepareKitCheck: {
    method: 'GET',
    path: '/api/v1/locations/:id/kit-checks/prepare',
    access: 'auth',
  },
  createKitCheck: { method: 'POST', path: '/api/v1/locations/:id/kit-checks', access: 'auth' },
  listKitChecks: { method: 'GET', path: '/api/v1/locations/:id/kit-checks', access: 'auth' },
  listAlerts: { method: 'GET', path: '/api/v1/alerts', access: 'auth' },
  alertSummary: { method: 'GET', path: '/api/v1/alerts/summary', access: 'auth' },
  recomputeAlerts: { method: 'POST', path: '/api/v1/alerts/recompute', access: 'admin' },
  exportReport: { method: 'GET', path: '/api/v1/exports/:report', access: 'auth', file: true },
  importTemplate: {
    method: 'GET',
    path: '/api/v1/imports/products/template.csv',
    access: 'admin',
    file: true,
  },
  importProducts: {
    method: 'POST',
    path: '/api/v1/imports/products',
    access: 'admin',
    bodyKind: 'csv',
  },
  getSettings: { method: 'GET', path: '/api/v1/settings', access: 'admin' },
  updateSettings: { method: 'PATCH', path: '/api/v1/settings', access: 'admin' },
  getPublicSettings: { method: 'GET', path: '/api/v1/settings/public', access: 'auth' },
  getEmailSettings: { method: 'GET', path: '/api/v1/settings/email', access: 'admin' },
  putEmailSettings: { method: 'PUT', path: '/api/v1/settings/email', access: 'admin' },
  testEmail: { method: 'POST', path: '/api/v1/settings/email/test', access: 'admin' },
  getBackupSettings: { method: 'GET', path: '/api/v1/settings/backup', access: 'admin' },
  putBackupSettings: { method: 'PUT', path: '/api/v1/settings/backup', access: 'admin' },
  listAudit: { method: 'GET', path: '/api/v1/audit', access: 'admin' },
  verifyAudit: { method: 'GET', path: '/api/v1/audit/verify', access: 'admin' },
  purgeAudit: { method: 'POST', path: '/api/v1/audit/purge', access: 'admin' },
  listBackups: { method: 'GET', path: '/api/v1/backups', access: 'admin' },
  createBackup: { method: 'POST', path: '/api/v1/backups', access: 'admin' },
  downloadBackup: { method: 'GET', path: '/api/v1/backups/:name', access: 'admin', file: true },
  uploadRestore: {
    method: 'POST',
    path: '/api/v1/backups/restore/upload',
    access: 'admin',
    bodyKind: 'binary',
  },
  applyRestore: {
    method: 'POST',
    path: '/api/v1/backups/restore/:stagingId/apply',
    access: 'admin',
  },
  rotateRecoveryCode: {
    method: 'POST',
    path: '/api/v1/backups/recovery-code/rotate',
    access: 'admin',
  },
  systemInfo: { method: 'GET', path: '/api/v1/system/info', access: 'admin' },
  systemIntegrity: { method: 'GET', path: '/api/v1/system/integrity', access: 'admin' },
  offlineSnapshot: { method: 'GET', path: '/api/v1/offline/snapshot', access: 'auth' },
} as const satisfies Table;
