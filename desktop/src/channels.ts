/** Canaux IPC de l'assistant (liste fermée, partagée par le préchargement et le processus principal). */
export const CHANNELS = {
  etat: 'gs-assistant:etat',
  principal: 'gs-assistant:principal',
  rechercher: 'gs-assistant:rechercher',
  connecter: 'gs-assistant:connecter',
} as const;

/** Réponses de l'assistant (structures simples, clonables). */
export interface EtatAssistant {
  plateforme: string;
  /** Un service 0.1.x semble installé sur ce PC (suggestion d'affichage, jamais une preuve). */
  serviceExistant: boolean;
}

export type ReponseSimple = { ok: true } | { ok: false; erreur: string };
