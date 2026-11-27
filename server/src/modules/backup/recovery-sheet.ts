/**
 * Données de la « Fiche de secours » imprimable (§5.12). Le rendu PDF est produit par le lot export
 * (WP6) à partir de cette structure ; elle n'est jamais stockée ni journalisée (contient le code).
 */
import { formatRecoveryCode, normalizeRecoveryCode } from '../../crypto/recovery-code.js';

export interface RecoverySheet {
  title: string;
  cabinetName: string;
  /** Date de génération lisible (JJ/MM/AAAA HH:MM, fuseau du cabinet). */
  generatedAt: string;
  recoveryCode: string;
  /** Les 5 groupes de 5 caractères, pour une mise en page en cases. */
  groups: string[];
  /** Empreinte de la clé publique : identique dans l'en-tête de chaque sauvegarde. */
  keyFingerprint: string;
  instructions: string[];
  warnings: string[];
}

export function buildRecoverySheet(input: {
  recoveryCode: string;
  cabinetName: string;
  generatedAt: Date;
  fingerprint: string;
  timeZone?: string;
}): RecoverySheet {
  const compact = normalizeRecoveryCode(input.recoveryCode);
  if (!compact) throw new Error('Code de récupération invalide');
  const code = formatRecoveryCode(compact);
  const generatedAt = new Intl.DateTimeFormat('fr-FR', {
    timeZone: input.timeZone ?? 'Europe/Paris',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(input.generatedAt);
  return {
    title: 'Fiche de secours — Gestion des stocks',
    cabinetName: input.cabinetName,
    generatedAt,
    recoveryCode: code,
    groups: code.split('-'),
    keyFingerprint: input.fingerprint,
    instructions: [
      'Ce code permet de restaurer les sauvegardes sur ce poste ou sur un nouvel ordinateur.',
      'Pour restaurer : Administration › Sauvegardes › Restaurer, choisir le fichier .gsbak puis saisir ce code.',
      'Le code ne contient que des lettres A à Z et des chiffres 2 à 7 (jamais 0, 1, 8 ni 9).',
      'Conservez cette fiche dans un lieu sûr, séparé de l’ordinateur et des clés USB de sauvegarde.',
    ],
    warnings: [
      'Sans ce code, les sauvegardes sont illisibles : personne ne peut le retrouver.',
      'Après un changement de code, les sauvegardes antérieures restent liées à l’ancien code : gardez l’ancienne fiche tant qu’elles existent.',
      'Ne photographiez pas cette fiche et ne l’envoyez pas par e-mail.',
    ],
  };
}
