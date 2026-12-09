/**
 * Préchargement de l'ASSISTANT de premier lancement uniquement (la fenêtre de l'application n'a
 * aucun préchargement). Expose via `contextBridge` six fonctions fixes ; aucun accès direct à
 * `ipcRenderer`, aucun canal libre, aucun objet Electron transmis à la page.
 */
import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS } from './channels.js';

contextBridge.exposeInMainWorld('gsBureau', {
  etat: (): Promise<unknown> => ipcRenderer.invoke(CHANNELS.etat),
  choisirPrincipal: (autoStart: boolean): Promise<unknown> =>
    ipcRenderer.invoke(CHANNELS.principal, Boolean(autoStart)),
  choisirServiceLocal: (): Promise<unknown> => ipcRenderer.invoke(CHANNELS.serviceLocal),
  rechercher: (): Promise<unknown> => ipcRenderer.invoke(CHANNELS.rechercher),
  recupererCa: (adresse: string): Promise<unknown> =>
    ipcRenderer.invoke(CHANNELS.ca, String(adresse)),
  confirmer: (adresse: string, empreinte: string): Promise<unknown> =>
    ipcRenderer.invoke(CHANNELS.confirmer, String(adresse), String(empreinte)),
});
