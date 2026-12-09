/**
 * Lancement automatique à l'ouverture de session (poste principal), fenêtre masquée : l'application
 * démarre le serveur et reste dans la zone de notification / la barre des menus.
 * Windows et macOS : `app.setLoginItemSettings`. Linux : fichier `~/.config/autostart` (AppImage).
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { app } from 'electron';
import { HIDDEN_ARG } from './args.js';

const LINUX_ENTRY = 'gestion-stock-bureau.desktop';
/** Valeur du registre `…\\CurrentVersion\\Run` (voir `build/installer.nsh`). */
export const LOGIN_ITEM_NAME = 'GestionStockBureau';

function linuxAutostartFile(): string {
  const base = process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config');
  return join(base, 'autostart', LINUX_ENTRY);
}

/** Échappement d'un argument pour la clé `Exec` d'un fichier .desktop. */
export function desktopExecQuote(path: string): string {
  return `"${path.replace(/[\\"`$]/g, (c) => `\\${c}`)}"`;
}

export function setAutoStart(enabled: boolean): void {
  if (!app.isPackaged) return; // jamais en développement
  if (process.platform === 'linux') {
    const file = linuxAutostartFile();
    const appImage = process.env.APPIMAGE;
    if (!enabled || !appImage) {
      rmSync(file, { force: true });
      return;
    }
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(
      file,
      [
        '[Desktop Entry]',
        'Type=Application',
        'Name=Gestion du stock',
        `Exec=${desktopExecQuote(appImage)} ${HIDDEN_ARG}`,
        'X-GNOME-Autostart-enabled=true',
        '',
      ].join('\n'),
    );
    return;
  }
  // Nom fixe de la valeur `Run` (HKCU) sous Windows : le désinstalleur NSIS la retire (RT3-12).
  app.setLoginItemSettings({ openAtLogin: enabled, args: [HIDDEN_ARG], name: LOGIN_ITEM_NAME });
}

/** Lancé par l'ouverture de session (sans fenêtre) ? */
export function launchedHidden(argv: readonly string[]): boolean {
  if (argv.includes(HIDDEN_ARG)) return true;
  return process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin === true;
}
