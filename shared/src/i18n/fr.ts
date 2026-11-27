import type { ErrorCode } from '../contracts/errors.js';

/**
 * Messages d'erreur en français simple, disant quoi faire (ENF-23).
 * Les détails éventuels (ex. `available`) sont interpolés ; aucune donnée sensible n'y figure.
 */
type Details = Readonly<Record<string, unknown>> | undefined;

const messages: Record<ErrorCode, string | ((d: Details) => string)> = {
  VALIDATION_ERROR: 'Certaines informations sont invalides. Corrigez les champs signalés.',
  INVALID_JSON: 'Requête illisible.',
  UNAUTHENTICATED: 'Vous devez vous connecter.',
  INVALID_CREDENTIALS:
    'Identifiant ou mot de passe incorrect, ou compte temporairement verrouillé.',
  SESSION_EXPIRED: 'Votre session a expiré. Reconnectez-vous.',
  DEVICE_NOT_PAIRED: 'Cet appareil n’est pas appairé.',
  DEVICE_REVOKED: 'Cet appareil a été révoqué.',
  FORBIDDEN: 'Vous n’avez pas les droits pour cette action.',
  PASSWORD_CHANGE_REQUIRED: 'Vous devez d’abord changer votre mot de passe.',
  CSRF_INVALID: 'Requête refusée. Rechargez la page puis réessayez.',
  ORIGIN_INVALID: 'Requête refusée (origine inconnue).',
  IP_FORBIDDEN: 'Accès refusé depuis ce réseau.',
  LOCAL_ONLY: 'Cette action n’est possible que depuis le réseau du cabinet.',
  SETUP_TOKEN_INVALID: 'Jeton d’installation invalide.',
  NOT_FOUND: 'Élément introuvable.',
  CONFLICT: 'Cette action entre en conflit avec des données existantes.',
  VERSION_CONFLICT:
    'Ces données ont été modifiées par quelqu’un d’autre. Rechargez la page puis recommencez.',
  BARCODE_TAKEN: 'Ce code-barres est déjà utilisé par un autre produit.',
  STOCK_INSUFFICIENT: (d) =>
    typeof d?.available === 'number'
      ? `Stock insuffisant : ${d.available} disponible${d.available > 1 ? 's' : ''}`
      : 'Stock insuffisant.',
  INVALID_CANCELLATION: 'Ce mouvement ne peut pas être annulé.',
  ALREADY_CANCELLED: 'Ce mouvement a déjà été annulé.',
  OPERATION_ID_CONFLICT: 'Opération déjà enregistrée par un autre utilisateur.',
  SETUP_ALREADY_DONE: 'L’installation a déjà été effectuée.',
  INVENTORY_CLOSED: 'Cet inventaire est clôturé.',
  INVENTORY_ALREADY_OPEN: 'Un inventaire est déjà en cours pour cet emplacement.',
  LAST_ADMIN: 'Impossible : il doit rester au moins un administrateur actif.',
  IMMUTABLE: 'Cet enregistrement ne peut pas être modifié.',
  PAYLOAD_TOO_LARGE: 'Fichier ou requête trop volumineux.',
  UNSUPPORTED_MEDIA_TYPE: 'Format de requête non accepté.',
  MISDIRECTED_REQUEST: 'Adresse du serveur non reconnue.',
  INVALID_BARCODE: 'Code illisible ou invalide.',
  LOT_REQUIRED: 'Le numéro de lot est obligatoire pour ce produit.',
  EXPIRY_REQUIRED: 'La date de péremption est obligatoire pour ce produit.',
  COLD_CHAIN_CONFIRMATION_REQUIRED:
    'Produit de la chaîne du froid hors frigo : confirmez pour continuer.',
  FEFO_OVERRIDE_CONFIRMATION_REQUIRED:
    'Ce lot n’est pas celui qui périme en premier : confirmez pour continuer.',
  PASSWORD_POLICY: 'Ce mot de passe n’est pas accepté. Choisissez-en un autre.',
  BACKUP_INVALID: 'Fichier de sauvegarde invalide ou altéré.',
  RECOVERY_CODE_INVALID: 'Code de récupération incorrect.',
  IMPORT_INVALID: 'Le fichier importé contient des erreurs.',
  RATE_LIMITED: 'Trop de tentatives. Patientez quelques minutes.',
  INTERNAL_ERROR: 'Une erreur inattendue est survenue. Réessayez.',
  INTEGRITY_ERROR: 'Incohérence détectée dans les données. Prévenez l’administrateur.',
  SERVICE_BUSY: 'Le serveur est occupé. Réessayez dans un instant.',
};

export function errorMessage(code: ErrorCode, details?: Details): string {
  const m = messages[code];
  return typeof m === 'function' ? m(details) : m;
}
