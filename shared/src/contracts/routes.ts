/**
 * Table UNIQUE des routes de l'API (§4.2, §5.5) — contrat gelé livré par WP0.
 *
 * - Chaque route déclare son `access` ; le serveur (`register-route.ts`) refuse de démarrer si une
 *   route n'a pas d'accès valide ou si une route Fastify est ajoutée sans passer par cette table.
 * - `remote` (§10.5) vaut `false` par défaut : refus sur le canal distant. Les routes de l'accès
 *   distant et de la 2FA (§10.6) seront ajoutées par WP13 via une PR dédiée.
 * - Les schémas `body`/`query`/`params` sont stricts ; `response` filtre la sortie.
 * - Le client web typé (`api.call('createExit', …)`) et la matrice d'autorisation des tests sont
 *   générés à partir de cette table.
 */
import type { z } from 'zod';
import * as auth from '../schemas/auth.js';
import * as users from '../schemas/users.js';
import * as catalog from '../schemas/catalog.js';
import * as locations from '../schemas/locations.js';
import * as kits from '../schemas/kits.js';
import * as stock from '../schemas/stock.js';
import * as inventory from '../schemas/inventory.js';
import * as alerts from '../schemas/alerts.js';
import * as settings from '../schemas/settings.js';
import * as email from '../schemas/email.js';
import * as backup from '../schemas/backup.js';
import * as imports from '../schemas/imports.js';
import * as audit from '../schemas/audit.js';
import * as system from '../schemas/system.js';
import * as offline from '../schemas/offline.js';
import * as exportsSchemas from '../schemas/exports.js';
import { FilePayload, idParams, NoContent } from '../schemas/common.js';

export type Access = 'public' | 'auth' | 'admin';
export const ACCESS_LEVELS: readonly Access[] = ['public', 'auth', 'admin'];
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** Nature du corps attendu : JSON par défaut ; CSV (import) ; flux binaire (restauration). */
export type BodyKind = 'json' | 'csv' | 'binary';

export const API_PREFIX = '/api/v1';

export interface RouteDef<B = unknown, Q = unknown, R = unknown, P = unknown> {
  method: HttpMethod;
  /** Chemin complet, syntaxe Fastify (`/api/v1/products/:id`). */
  path: string;
  access: Access;
  /** Autorisée sur le canal distant (§10.5). Défaut `false`. */
  remote?: boolean;
  body?: z.ZodType<B>;
  query?: z.ZodType<Q>;
  params?: z.ZodType<P>;
  response: z.ZodType<R>;
  /** Statut de succès (défaut 200). */
  status?: 200 | 201 | 204;
  bodyKind?: BodyKind;
  /** Taille maximale du corps en octets (défaut global 64 Kio). */
  bodyLimit?: number;
  rateLimit?: 'login' | 'export';
  /** Route encore permise quand `must_change_password=1` (§4.1). */
  allowWhenPasswordChangeRequired?: boolean;
  /** Élévation à `admin` selon les paramètres (ex. exports `movements`/`audit`). */
  adminWhen?: (params: Record<string, unknown>) => boolean;
  /**
   * « Lecture tracée » (RT-03, §5.4) : route GET dont la seule écriture est une entrée du journal
   * d'audit (export, téléchargement, vérification). Exception documentée au principe « aucun GET
   * ne modifie l'état » : aucune donnée métier n'est modifiée, et la requête n'est pas déclenchable
   * en cross-site (cookie `SameSite=Strict`). Réservé aux GET ; toute autre route GET qui écrit en
   * base est un défaut (test `get-routes-state.test.ts`).
   */
  tracedRead?: true;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyRouteDef = RouteDef<any, any, any, any>;

const api = (p: string): string => `${API_PREFIX}${p}`;

export const routes = {
  // ---- Système public ----
  health: { method: 'GET', path: api('/health'), access: 'public', response: system.Health },
  caCertificate: {
    // Hors préfixe API : servi aussi sur le port HTTP 8080 (page « Installer le certificat »).
    method: 'GET',
    path: '/ca.crt',
    access: 'public',
    response: FilePayload,
  },

  // ---- Installation ----
  setupStatus: {
    method: 'GET',
    path: api('/setup/status'),
    access: 'public',
    response: auth.SetupStatus,
  },
  setup: {
    method: 'POST',
    path: api('/setup'),
    access: 'public',
    body: auth.SetupInput,
    response: auth.SetupResult,
    status: 201,
    rateLimit: 'login',
  },

  // ---- Authentification ----
  login: {
    method: 'POST',
    path: api('/auth/login'),
    access: 'public',
    body: auth.LoginInput,
    response: auth.LoginResult,
    rateLimit: 'login',
  },
  logout: {
    method: 'POST',
    path: api('/auth/logout'),
    access: 'auth',
    response: NoContent,
    status: 204,
    allowWhenPasswordChangeRequired: true,
  },
  me: {
    method: 'GET',
    path: api('/auth/me'),
    access: 'auth',
    response: auth.MeResult,
    allowWhenPasswordChangeRequired: true,
  },
  changePassword: {
    method: 'POST',
    path: api('/auth/password'),
    access: 'auth',
    body: auth.ChangePasswordInput,
    response: NoContent,
    status: 204,
    allowWhenPasswordChangeRequired: true,
  },

  // ---- Utilisateurs ----
  listUsers: { method: 'GET', path: api('/users'), access: 'admin', response: users.UserList },
  createUser: {
    method: 'POST',
    path: api('/users'),
    access: 'admin',
    body: users.CreateUserInput,
    response: users.UserSummary,
    status: 201,
  },
  updateUser: {
    method: 'PATCH',
    path: api('/users/:id'),
    access: 'admin',
    params: idParams,
    body: users.UpdateUserInput,
    response: users.UserSummary,
  },
  resetUserPassword: {
    method: 'POST',
    path: api('/users/:id/reset-password'),
    access: 'admin',
    params: idParams,
    body: users.ResetPasswordInput,
    response: NoContent,
    status: 204,
  },
  unlockUser: {
    method: 'POST',
    path: api('/users/:id/unlock'),
    access: 'admin',
    params: idParams,
    response: NoContent,
    status: 204,
  },
  anonymizeUser: {
    method: 'POST',
    path: api('/users/:id/anonymize'),
    access: 'admin',
    params: idParams,
    body: users.AnonymizeInput,
    response: NoContent,
    status: 204,
  },
  exportUser: {
    method: 'GET',
    path: api('/users/:id/export'),
    access: 'admin',
    params: idParams,
    response: users.UserExport,
  },

  // ---- Catégories ----
  listCategories: {
    method: 'GET',
    path: api('/categories'),
    access: 'auth',
    response: catalog.CategoryList,
  },
  createCategory: {
    method: 'POST',
    path: api('/categories'),
    access: 'admin',
    body: catalog.CreateCategoryInput,
    response: catalog.Category,
    status: 201,
  },
  updateCategory: {
    method: 'PATCH',
    path: api('/categories/:id'),
    access: 'admin',
    params: idParams,
    body: catalog.UpdateCategoryInput,
    response: catalog.Category,
  },

  // ---- Emplacements ----
  listLocations: {
    method: 'GET',
    path: api('/locations'),
    access: 'auth',
    query: locations.LocationListQuery,
    response: locations.LocationList,
  },
  createLocation: {
    method: 'POST',
    path: api('/locations'),
    access: 'admin',
    body: locations.CreateLocationInput,
    response: locations.Location,
    status: 201,
  },
  updateLocation: {
    method: 'PATCH',
    path: api('/locations/:id'),
    access: 'admin',
    params: idParams,
    body: locations.UpdateLocationInput,
    response: locations.Location,
  },

  // ---- Produits et codes-barres ----
  listProducts: {
    method: 'GET',
    path: api('/products'),
    access: 'auth',
    query: catalog.ProductListQuery,
    response: catalog.ProductList,
  },
  getProduct: {
    method: 'GET',
    path: api('/products/:id'),
    access: 'auth',
    params: idParams,
    response: catalog.ProductDetail,
  },
  createProduct: {
    method: 'POST',
    path: api('/products'),
    access: 'auth',
    body: catalog.CreateProductInput,
    response: catalog.ProductDetail,
    status: 201,
  },
  updateProduct: {
    method: 'PATCH',
    path: api('/products/:id'),
    access: 'auth',
    params: idParams,
    body: catalog.UpdateProductInput,
    response: catalog.ProductDetail,
  },
  archiveProduct: {
    method: 'POST',
    path: api('/products/:id/archive'),
    access: 'admin',
    params: idParams,
    response: NoContent,
    status: 204,
  },
  unarchiveProduct: {
    method: 'POST',
    path: api('/products/:id/unarchive'),
    access: 'admin',
    params: idParams,
    response: NoContent,
    status: 204,
  },
  addBarcode: {
    method: 'POST',
    path: api('/products/:id/barcodes'),
    access: 'auth',
    params: idParams,
    body: catalog.AddBarcodeInput,
    response: catalog.Barcode,
    status: 201,
  },
  removeBarcode: {
    method: 'DELETE',
    path: api('/products/:id/barcodes/:barcodeId'),
    access: 'admin',
    params: catalog.BarcodeParams,
    response: NoContent,
    status: 204,
  },
  resolveScan: {
    method: 'POST',
    path: api('/scan/resolve'),
    access: 'auth',
    body: catalog.ScanResolveInput,
    response: catalog.ScanResolveResult,
  },

  // ---- Stock et mouvements ----
  listStock: {
    method: 'GET',
    path: api('/stock'),
    access: 'auth',
    query: stock.StockQuery,
    response: stock.StockLineList,
  },
  orderSuggestions: {
    method: 'GET',
    path: api('/orders/suggestions'),
    access: 'auth',
    response: stock.OrderSuggestions,
  },
  createEntries: {
    method: 'POST',
    path: api('/movements/entries'),
    access: 'auth',
    body: stock.EntriesInput,
    response: stock.OperationResult,
    status: 201,
  },
  previewExit: {
    method: 'POST',
    path: api('/movements/exits/preview'),
    access: 'auth',
    body: stock.ExitPreviewInput,
    response: stock.ExitPreview,
  },
  createExit: {
    method: 'POST',
    path: api('/movements/exits'),
    access: 'auth',
    body: stock.ExitInput,
    response: stock.OperationResult,
    status: 201,
  },
  createTransfer: {
    method: 'POST',
    path: api('/movements/transfers'),
    access: 'auth',
    body: stock.TransferInput,
    response: stock.OperationResult,
    status: 201,
  },
  createAdjustment: {
    method: 'POST',
    path: api('/movements/adjustments'),
    access: 'admin',
    body: stock.AdjustmentInput,
    response: stock.OperationResult,
    status: 201,
  },
  cancelMovement: {
    // Règle objet dans le service : auteur < 24 h, sinon admin (EF-37).
    method: 'POST',
    path: api('/movements/:id/cancel'),
    access: 'auth',
    params: idParams,
    body: stock.CancelMovementInput,
    response: stock.OperationResult,
    status: 201,
  },
  listMovements: {
    method: 'GET',
    path: api('/movements'),
    access: 'auth',
    query: stock.MovementListQuery,
    response: stock.MovementList,
  },

  // ---- Inventaires ----
  createInventory: {
    method: 'POST',
    path: api('/inventories'),
    access: 'auth',
    body: inventory.CreateInventoryInput,
    response: inventory.InventorySummary,
    status: 201,
  },
  listInventories: {
    method: 'GET',
    path: api('/inventories'),
    access: 'auth',
    query: inventory.InventoryListQuery,
    response: inventory.InventoryList,
  },
  getInventory: {
    method: 'GET',
    path: api('/inventories/:id'),
    access: 'auth',
    params: idParams,
    response: inventory.InventoryDetail,
  },
  putInventoryLine: {
    method: 'PUT',
    path: api('/inventories/:id/lines'),
    access: 'auth',
    params: idParams,
    body: inventory.PutInventoryLineInput,
    response: inventory.InventoryLine,
  },
  validateInventory: {
    method: 'POST',
    path: api('/inventories/:id/validate'),
    access: 'auth',
    params: idParams,
    body: inventory.ValidateInventoryInput,
    response: inventory.ValidateInventoryResult,
  },
  cancelInventory: {
    // Règle objet dans le service : auteur ou admin.
    method: 'POST',
    path: api('/inventories/:id/cancel'),
    access: 'auth',
    params: idParams,
    response: NoContent,
    status: 204,
  },

  // ---- Trousses ----
  getKitItems: {
    method: 'GET',
    path: api('/locations/:id/kit-items'),
    access: 'auth',
    params: idParams,
    response: kits.KitItemList,
  },
  putKitItems: {
    method: 'PUT',
    path: api('/locations/:id/kit-items'),
    access: 'admin',
    params: idParams,
    body: kits.PutKitItemsInput,
    response: kits.KitItemList,
  },
  prepareKitCheck: {
    method: 'GET',
    path: api('/locations/:id/kit-checks/prepare'),
    access: 'auth',
    params: idParams,
    response: kits.KitCheckPreparation,
  },
  createKitCheck: {
    method: 'POST',
    path: api('/locations/:id/kit-checks'),
    access: 'auth',
    params: idParams,
    body: kits.CreateKitCheckInput,
    response: kits.KitCheck,
    status: 201,
  },
  listKitChecks: {
    method: 'GET',
    path: api('/locations/:id/kit-checks'),
    access: 'auth',
    params: idParams,
    response: kits.KitCheckList,
  },

  // ---- Alertes ----
  listAlerts: {
    method: 'GET',
    path: api('/alerts'),
    access: 'auth',
    query: alerts.AlertListQuery,
    response: alerts.AlertList,
  },
  alertSummary: {
    method: 'GET',
    path: api('/alerts/summary'),
    access: 'auth',
    response: alerts.AlertSummary,
  },
  recomputeAlerts: {
    method: 'POST',
    path: api('/alerts/recompute'),
    access: 'admin',
    response: alerts.RecomputeResult,
  },

  // ---- Exports et imports ----
  exportReport: {
    method: 'GET',
    path: api('/exports/:report'),
    access: 'auth',
    adminWhen: (params) =>
      typeof params.report === 'string' && exportsSchemas.isAdminReport(params.report),
    params: exportsSchemas.ExportParams,
    query: exportsSchemas.ExportQuery,
    response: FilePayload,
    rateLimit: 'export',
    tracedRead: true,
  },
  importTemplate: {
    method: 'GET',
    path: api('/imports/products/template.csv'),
    access: 'admin',
    response: FilePayload,
  },
  importProducts: {
    method: 'POST',
    path: api('/imports/products'),
    access: 'admin',
    bodyKind: 'csv',
    bodyLimit: imports.IMPORT_LIMITS.maxBytes,
    query: imports.ImportProductsQuery,
    response: imports.ImportResult,
  },

  // ---- Réglages ----
  getSettings: {
    method: 'GET',
    path: api('/settings'),
    access: 'admin',
    response: settings.GeneralSettings,
  },
  updateSettings: {
    method: 'PATCH',
    path: api('/settings'),
    access: 'admin',
    body: settings.UpdateGeneralSettingsInput,
    response: settings.GeneralSettings,
  },
  getPublicSettings: {
    method: 'GET',
    path: api('/settings/public'),
    access: 'auth',
    response: auth.PublicSettings,
  },
  getEmailSettings: {
    method: 'GET',
    path: api('/settings/email'),
    access: 'admin',
    response: email.EmailSettings,
  },
  putEmailSettings: {
    method: 'PUT',
    path: api('/settings/email'),
    access: 'admin',
    body: email.PutEmailSettingsInput,
    response: email.EmailSettings,
  },
  testEmail: {
    method: 'POST',
    path: api('/settings/email/test'),
    access: 'admin',
    body: email.EmailTestInput,
    response: email.EmailTestResult,
  },
  getBackupSettings: {
    method: 'GET',
    path: api('/settings/backup'),
    access: 'admin',
    response: backup.BackupSettings,
  },
  putBackupSettings: {
    method: 'PUT',
    path: api('/settings/backup'),
    access: 'admin',
    body: backup.PutBackupSettingsInput,
    response: backup.BackupSettings,
  },

  // ---- Audit ----
  listAudit: {
    method: 'GET',
    path: api('/audit'),
    access: 'admin',
    query: audit.AuditListQuery,
    response: audit.AuditList,
  },
  verifyAudit: {
    method: 'GET',
    path: api('/audit/verify'),
    access: 'admin',
    tracedRead: true,
    response: audit.AuditVerifyResult,
  },
  purgeAudit: {
    method: 'POST',
    path: api('/audit/purge'),
    access: 'admin',
    body: audit.AuditPurgeInput,
    response: audit.AuditPurgeResult,
  },

  // ---- Sauvegardes ----
  listBackups: {
    method: 'GET',
    path: api('/backups'),
    access: 'admin',
    response: backup.BackupList,
  },
  createBackup: {
    method: 'POST',
    path: api('/backups'),
    access: 'admin',
    response: backup.BackupCreated,
    status: 201,
  },
  downloadBackup: {
    // Réponse en flux (fichier potentiellement volumineux) envoyée directement par le handler.
    method: 'GET',
    path: api('/backups/:name'),
    access: 'admin',
    tracedRead: true,
    params: backup.BackupParams,
    response: FilePayload,
  },
  uploadRestore: {
    method: 'POST',
    path: api('/backups/restore/upload'),
    access: 'admin',
    bodyKind: 'binary',
    bodyLimit: 500 * 1024 * 1024,
    response: backup.RestoreStaged,
  },
  applyRestore: {
    method: 'POST',
    path: api('/backups/restore/:stagingId/apply'),
    access: 'admin',
    params: backup.RestoreParams,
    body: backup.RestoreApplyInput,
    response: backup.RestoreApplyResult,
  },
  rotateRecoveryCode: {
    method: 'POST',
    path: api('/backups/recovery-code/rotate'),
    access: 'admin',
    body: backup.RotateRecoveryCodeInput,
    response: backup.RotateRecoveryCodeResult,
  },

  // ---- Système ----
  systemInfo: {
    method: 'GET',
    path: api('/system/info'),
    access: 'admin',
    response: system.SystemInfo,
  },
  systemIntegrity: {
    method: 'GET',
    path: api('/system/integrity'),
    access: 'admin',
    // Audit `INTEGRITY_MISMATCH` uniquement en cas d'écart.
    tracedRead: true,
    response: system.IntegrityReport,
  },

  // ---- Hors ligne ----
  offlineSnapshot: {
    // `If-None-Match` → 304 (géré par le handler) ; réponse compressée.
    method: 'GET',
    path: api('/offline/snapshot'),
    access: 'auth',
    response: offline.OfflineSnapshot,
  },
} as const satisfies Record<string, AnyRouteDef>;

export type Routes = typeof routes;
export type RouteName = keyof Routes;

type SchemaIn<S> = S extends z.ZodType ? z.input<S> : undefined;
type SchemaOut<S> = S extends z.ZodType ? z.output<S> : undefined;
type Field<K extends RouteName, F extends string> = F extends keyof Routes[K]
  ? Routes[K][F]
  : undefined;

/** Corps tel qu'envoyé par le client (avant valeurs par défaut). */
export type RouteBodyInput<K extends RouteName> = SchemaIn<Field<K, 'body'>>;
/** Corps tel que reçu par le handler (après validation). */
export type RouteBody<K extends RouteName> = SchemaOut<Field<K, 'body'>>;
export type RouteQueryInput<K extends RouteName> = SchemaIn<Field<K, 'query'>>;
export type RouteQuery<K extends RouteName> = SchemaOut<Field<K, 'query'>>;
export type RouteParams<K extends RouteName> = SchemaOut<Field<K, 'params'>>;
export type RouteParamsInput<K extends RouteName> = SchemaIn<Field<K, 'params'>>;
export type RouteResponse<K extends RouteName> = z.output<Routes[K]['response']>;

/** Liste des routes (pour la matrice d'autorisation et les contrôles de démarrage). */
export const ROUTE_LIST: ReadonlyArray<AnyRouteDef & { name: RouteName }> = (
  Object.keys(routes) as RouteName[]
).map((name) => ({ ...(routes[name] as AnyRouteDef), name }));
