/**
 * Énumérations métier partagées client/serveur.
 * Chaque liste reflète exactement les contraintes CHECK de `0001_init.sql` (§3) :
 * toute modification impose une nouvelle migration.
 */

export const ROLES = ['admin', 'user'] as const;
export type Role = (typeof ROLES)[number];

export const LOCATION_TYPES = [
  'salle_soin',
  'reserve',
  'frigo',
  'trousse_urgence',
  'trousse_visite',
  'autre',
] as const;
export type LocationType = (typeof LOCATION_TYPES)[number];
/** Types d'emplacement pouvant porter une périodicité de contrôle (trousses). */
export const KIT_LOCATION_TYPES = ['trousse_urgence', 'trousse_visite'] as const;

export const BARCODE_TYPES = ['EAN13', 'EAN8', 'UPCA', 'CIP13', 'GTIN14', 'INTERNAL'] as const;
export type BarcodeType = (typeof BARCODE_TYPES)[number];

export const MOVEMENT_TYPES = [
  'ENTREE',
  'SORTIE',
  'TRANSFERT',
  'REGULARISATION',
  'ANNULATION',
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

/** Tous les motifs acceptés par la table `movements`. */
export const MOVEMENT_REASONS = [
  'SOIN',
  'PERIME',
  'CASSE',
  'PERTE',
  'DON',
  'AUTRE',
  'INVENTAIRE',
  'CORRECTION',
  'CONTROLE_TROUSSE',
] as const;
export type MovementReason = (typeof MOVEMENT_REASONS)[number];

/** Motifs proposés à l'utilisateur pour une sortie (EF-33). */
export const EXIT_REASONS = ['SOIN', 'PERIME', 'CASSE', 'PERTE', 'DON', 'AUTRE'] as const;
export type ExitReason = (typeof EXIT_REASONS)[number];

export const INVENTORY_STATUSES = ['EN_COURS', 'VALIDEE', 'ANNULEE'] as const;
export type InventoryStatus = (typeof INVENTORY_STATUSES)[number];

export const KIT_CHECK_RESULTS = ['CONFORME', 'NON_CONFORME'] as const;
export type KitCheckResult = (typeof KIT_CHECK_RESULTS)[number];

export const ALERT_TYPES = [
  'RUPTURE',
  'STOCK_BAS',
  'PEREMPTION_PROCHE',
  'PERIME',
  'CONTROLE_TROUSSE_RETARD',
  'TROUSSE_INCOMPLETE',
] as const;
export type AlertType = (typeof ALERT_TYPES)[number];

export const ALERT_SEVERITIES = ['info', 'warning', 'critical'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

export const ALERT_STATUSES = ['ACTIVE', 'RESOLUE'] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];

/** État synthétique d'un produit (filtre `state` de GET /products). */
export const PRODUCT_STATES = [
  'OK',
  'STOCK_BAS',
  'RUPTURE',
  'PEREMPTION_PROCHE',
  'PERIME',
] as const;
export type ProductState = (typeof PRODUCT_STATES)[number];

export const JOB_NAMES = [
  'daily-recompute',
  'email-digest',
  'email-outbox',
  'auto-backup',
  'housekeeping',
  'cert-check',
] as const;
export type JobName = (typeof JOB_NAMES)[number];

export const JOB_STATUSES = ['RUNNING', 'OK', 'ECHEC', 'IGNORE'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const EMAIL_KINDS = ['DIGEST', 'REMINDER', 'SECURITY'] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

export const EMAIL_STATUSES = ['EN_ATTENTE', 'ENVOYE', 'REMPLACE', 'ABANDONNE'] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

export const SMTP_SECURITY = ['tls', 'starttls'] as const;
export type SmtpSecurity = (typeof SMTP_SECURITY)[number];

/** Noms autorisés dans la table `secrets`. */
export const SECRET_NAMES = ['smtp_password', 'tls_ca_key', 'backup_private_key_wrapped'] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

/** Rapports exportables (GET /exports/:report) hors rapports paramétrés par identifiant. */
export const EXPORT_REPORTS = ['stock', 'orders', 'expiry', 'movements', 'audit'] as const;
export type ExportReport = (typeof EXPORT_REPORTS)[number];
/** Rapports réservés à l'admin (§4.2). */
export const ADMIN_EXPORT_REPORTS = ['movements', 'audit'] as const;
export const EXPORT_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** Canal d'écoute (§10.2) : fixé par le listener, jamais par un en-tête. */
export const CHANNELS = ['local', 'remote'] as const;
export type Channel = (typeof CHANNELS)[number];

/** Actions du journal d'audit (§5.11 ; actions de l'accès distant §10.5 incluses). */
export const AUDIT_ACTIONS = [
  'SETUP_DONE',
  'AUTH_LOGIN_OK',
  'AUTH_LOGIN_FAIL',
  'AUTH_LOCKED',
  'AUTH_LOGOUT',
  'AUTH_PASSWORD_CHANGED',
  'USER_CREATED',
  'USER_UPDATED',
  'USER_PASSWORD_RESET',
  'USER_UNLOCKED',
  'USER_ANONYMIZED',
  'CATEGORY_CREATED',
  'CATEGORY_UPDATED',
  'PRODUCT_CREATED',
  'PRODUCT_UPDATED',
  'PRODUCT_ARCHIVED',
  'PRODUCT_UNARCHIVED',
  'BARCODE_ADDED',
  'BARCODE_REMOVED',
  'LOCATION_CREATED',
  'LOCATION_UPDATED',
  'KIT_ITEMS_UPDATED',
  'KIT_CHECK_DONE',
  'STOCK_OPERATION',
  'MOVEMENT_CANCELLED',
  'INVENTORY_STARTED',
  'INVENTORY_VALIDATED',
  'INVENTORY_CANCELLED',
  'SETTINGS_UPDATED',
  'EMAIL_SETTINGS_UPDATED',
  'EMAIL_SENT',
  'EMAIL_FAILED',
  'EXPORT_DONE',
  'IMPORT_DONE',
  'BACKUP_CREATED',
  'BACKUP_DOWNLOADED',
  'BACKUP_RESTORED',
  'BACKUP_FAILED',
  'RECOVERY_CODE_ROTATED',
  'AUDIT_VERIFIED',
  'AUDIT_PURGED',
  'ACCESS_DENIED',
  'INTEGRITY_MISMATCH',
  'SYSTEM_STARTED',
  'MIGRATION_APPLIED',
  'CERT_RENEWED',
  'PUBLIC_EXPOSURE_WARNING',
  'REMOTE_ENABLED',
  'REMOTE_DISABLED',
  'REMOTE_RESET',
  'REMOTE_LOCKDOWN',
  'REMOTE_PAIRING_CREATED',
  'REMOTE_DEVICE_PAIRED',
  'REMOTE_DEVICE_REVOKED',
  'REMOTE_DEVICE_EXPIRED',
  'REMOTE_LOGIN_OK',
  'REMOTE_LOGIN_FAIL',
  'MFA_ENROLLED',
  'MFA_DISABLED',
  'MFA_RECOVERY_USED',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
