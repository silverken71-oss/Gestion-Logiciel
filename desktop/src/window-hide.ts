/**
 * Masquer la fenêtre du poste principal (le serveur continue pour les autres postes).
 *
 * macOS : masquer une fenêtre en plein écran laisse son « bureau » plein écran affiché, tout noir.
 * On quitte donc d'abord le plein écran, puis on masque une fois la transition terminée.
 */
export interface HideableWindow {
  isFullScreen(): boolean;
  setFullScreen(flag: boolean): void;
  once(event: 'leave-full-screen', listener: () => void): unknown;
  hide(): void;
}

export function hideWindow(win: HideableWindow): void {
  if (win.isFullScreen()) {
    win.once('leave-full-screen', () => win.hide());
    win.setFullScreen(false);
    return;
  }
  win.hide();
}
