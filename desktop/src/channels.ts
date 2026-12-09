/** Canaux IPC de l'assistant (liste fermée, partagée par le préchargement et le processus principal). */
export const CHANNELS = {
  etat: 'gs-assistant:etat',
  principal: 'gs-assistant:principal',
  serviceLocal: 'gs-assistant:service-local',
  rechercher: 'gs-assistant:rechercher',
  ca: 'gs-assistant:ca',
  confirmer: 'gs-assistant:confirmer',
} as const;

/** Réponses de l'assistant (structures simples, clonables). */
export interface EtatAssistant {
  plateforme: string;
  serviceExistant: boolean;
  serviceActif: boolean;
}

export type ReponseCa =
  { ok: true; hote: string; empreinte: string; groupes: string[] } | { ok: false; erreur: string };

export type ReponseSimple = { ok: true } | { ok: false; erreur: string };
