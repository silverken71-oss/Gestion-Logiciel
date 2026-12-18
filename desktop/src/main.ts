/**
 * Processus principal de l'application de bureau (ADR 0080).
 *
 *  - Premier lancement : assistant (poste principal / poste secondaire / service 0.1.x existant).
 *  - Poste principal : lance le serveur existant (exécutable SEA embarqué) en processus enfant,
 *    données dans le dossier utilisateur, écoute LAN HTTPS (CA locale) ; reste dans la zone de
 *    notification quand la fenêtre est fermée ; lancement à l'ouverture de session.
 *  - Poste secondaire : affiche le poste principal en HTTPS, CA du cabinet épinglée (TOFU).
 * Une seule instance. Aucune intégration Node dans les pages ; voir `security.ts`.
 * Application installée : arguments de lancement en liste blanche (RT3-05) ; crochets du test de
 * démarrage absents des paquets livrés (`__GS_TEST_HOOKS__`, RT3-04).
 * Mises à jour : recherche, fenêtre, installation et redémarrage (`updater.ts`, ADR 0081).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, clipboard, dialog, Menu, nativeImage, Tray } from 'electron';
import {
  createWizardWindow,
  registerWizardHandlers,
  registerWizardScheme,
  serveWizardFiles,
} from './assistant.js';
import { DANGEROUS_SWITCHES, refusedArguments } from './args.js';
import { launchedHidden, setAutoStart } from './autostart.js';
import {
  appOrigin,
  appUrl,
  LOCAL_HOST,
  parseDesktopConfig,
  type DesktopConfig,
  type PrincipalConfig,
} from './config.js';
import { installGlobalGuards, allowOrigin, pinCa, setAppOrigin } from './security.js';
import { resolveServerCommand, serverArgs, type ServerCommand } from './server-command.js';
import { ServerProcess } from './server-process.js';
import { deleteConfig, loadConfig, saveConfig } from './store.js';
import {
  checkForUpdates,
  prefs as updatePrefs,
  runPendingInstall,
  setAutomaticChecks,
  smokeUpdate,
  startUpdater,
  updatesConfigured,
} from './updater.js';
import { hideWindow } from './window-hide.js';
import { verificationCode } from '../../server/src/tls/verification-code.js';

/** Test de démarrage : impossible dans un paquet livré (constante `false` à la construction). */
const SMOKE = __GS_TEST_HOOKS__ ? process.env.GS_DESKTOP_SMOKE === '1' : false;
const SMOKE_TIMEOUT_MS = 120_000;
const DIST = __dirname;
const ICON = join(DIST, 'icons', 'icon.png');
const APP_NAME = 'Gestion du stock';

let config: DesktopConfig | null = null;
let mainWindow: BrowserWindow | null = null;
let wizardWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let server: ServerProcess | null = null;
let quitting = false;
let serverStopped = false;
let trayHintShown = false;
let refreshTray: (() => void) | null = null;

function iconPath(): string | undefined {
  return existsSync(ICON) ? ICON : undefined;
}

function fail(message: string): void {
  if (__GS_TEST_HOOKS__ && SMOKE) {
    process.stderr.write(`GS_DESKTOP_SMOKE_FAIL ${message}\n`);
    app.exit(1);
    return;
  }
  dialog.showErrorBox(APP_NAME, message);
}

// ---------------------------------------------------------------- fenêtre de l'application

function showMainWindow(): void {
  if (!config) return;
  if (!mainWindow) mainWindow = createAppWindow(config);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createAppWindow(current: DesktopConfig): BrowserWindow {
  const icon = iconPath();
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 640,
    minHeight: 480,
    title: APP_NAME,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    ...(icon ? { icon } : {}),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      // Correcteur orthographique désactivé : il téléchargerait des dictionnaires sur Internet.
      spellcheck: false,
    },
  });
  const origin = appOrigin(current);
  allowOrigin(win.webContents, origin);
  win.once('ready-to-show', () => win.show());

  win.on('close', (event) => {
    if (quitting || current.mode !== 'principal') return;
    // Poste principal : la fenêtre se ferme, le serveur continue pour les autres postes.
    event.preventDefault();
    hideWindow(win);
    if (!trayHintShown && tray && process.platform === 'win32') {
      trayHintShown = true;
      tray.displayBalloon({
        title: APP_NAME,
        content:
          'Le stock reste disponible pour les autres postes. Pour quitter : clic droit sur l’icône.',
      });
    }
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 : navigation annulée
    void onLoadFailure(win, `${description} (${code}) — ${url}`);
  });

  if (__GS_TEST_HOOKS__ && SMOKE)
    win.webContents.once('did-finish-load', () => void smokeCheck(win, origin));

  void win.loadURL(appUrl(current));
  return win;
}

/**
 * Test de démarrage : vérifie DANS la page que Node n'est pas exposé, que le contexte est
 * sécurisé (WebCrypto du coffre hors ligne) et que le service worker (mode hors ligne) s'active.
 */
async function smokeCheck(win: BrowserWindow, origin: string): Promise<void> {
  const url = win.webContents.getURL();
  if (!url.startsWith(origin)) return fail(`adresse inattendue : ${url}`);
  const probe = `(async () => {
    const sw = await Promise.race([
      navigator.serviceWorker.ready.then(() => 'actif'),
      new Promise((r) => setTimeout(() => r('absent'), 20000)),
    ]);
    return [typeof require, typeof process, String(window.isSecureContext),
      typeof crypto.subtle, sw].join(' ');
  })()`;
  const result = String(await win.webContents.executeJavaScript(probe));
  process.stdout.write(
    `GS_DESKTOP_SMOKE_OK url=${url} titre=${JSON.stringify(win.webContents.getTitle())} ` +
      `page=[${result}]\n`,
  );
  app.quit();
}

async function onLoadFailure(win: BrowserWindow, detail: string): Promise<void> {
  if (__GS_TEST_HOOKS__ && SMOKE) return fail(`chargement impossible : ${detail}`);
  const secondary = config?.mode !== 'principal';
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    title: APP_NAME,
    message: secondary
      ? 'Le poste principal ne répond pas.'
      : 'L’application ne parvient pas à afficher le stock.',
    detail: secondary
      ? 'Vérifiez que l’application est ouverte sur le poste principal et que ce poste est sur le réseau du cabinet.\n\n' +
        detail
      : detail,
    buttons: ['Réessayer', 'Changer de mode…', 'Quitter'],
    defaultId: 0,
    cancelId: 2,
  });
  if (response === 0 && config) void win.loadURL(appUrl(config));
  else if (response === 1) await changeMode();
  else app.quit();
}

// ---------------------------------------------------------------- menus

async function changeMode(): Promise<void> {
  const { response } = await dialog.showMessageBox({
    type: 'question',
    title: APP_NAME,
    message: 'Changer le rôle de ce poste ?',
    detail:
      'L’assistant de premier lancement s’ouvrira au redémarrage de l’application. Les données du stock ne sont pas supprimées.',
    buttons: ['Changer', 'Annuler'],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return;
  deleteConfig(app.getPath('userData'));
  setAutoStart(false);
  app.relaunch();
  app.quit();
}

/** Éléments « mises à jour » du menu Fichier et du menu de l'icône de notification. */
function updateMenuItems(): Electron.MenuItemConstructorOptions[] {
  const configured = updatesConfigured();
  return [
    { label: 'Rechercher les mises à jour…', click: () => void checkForUpdates(true) },
    {
      label: 'Rechercher automatiquement les mises à jour',
      type: 'checkbox',
      enabled: configured,
      checked: configured && updatePrefs().automatique,
      click: (item) => setAutomaticChecks(item.checked),
    },
  ];
}

function buildAppMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ label: APP_NAME, role: 'appMenu' as const }] : []),
    {
      label: 'Fichier',
      submenu: [
        { label: 'Recharger', accelerator: 'CmdOrCtrl+R', click: () => mainWindow?.reload() },
        { label: 'Changer de mode…', click: () => void changeMode() },
        { type: 'separator' },
        ...updateMenuItems(),
        { type: 'separator' },
        { label: 'Quitter', role: 'quit' },
      ],
    },
    { label: 'Édition', role: 'editMenu' },
    {
      label: 'Affichage',
      submenu: [
        { label: 'Taille réelle', role: 'resetZoom' },
        { label: 'Agrandir', role: 'zoomIn' },
        { label: 'Réduire', role: 'zoomOut' },
        { type: 'separator' },
        { label: 'Plein écran', role: 'togglefullscreen' },
      ],
    },
    { label: 'Fenêtre', role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function showAddresses(): Promise<void> {
  const info = server?.info;
  const urls = info?.urls ?? [];
  const { response } = await dialog.showMessageBox({
    type: 'info',
    title: APP_NAME,
    message: 'Adresse pour les autres postes',
    detail:
      (urls.length > 0
        ? `Sur les autres ordinateurs, installez l’application et choisissez « Ce PC se connecte au poste principal », avec l’adresse :\n\n${urls.join('\n')}`
        : 'Aucune adresse réseau détectée : ce PC est-il connecté au réseau du cabinet ?') +
      `\n\nCode de vérification à saisir sur l’autre poste :\n${currentCode() ?? '—'}` +
      `\n\nEmpreinte du certificat (téléphones et tablettes) :\n${info?.caFingerprint ?? '—'}\n\nTéléphones et tablettes : ouvrez l’adresse dans le navigateur.`,
    buttons: urls.length > 0 ? ['Copier l’adresse', 'Fermer'] : ['Fermer'],
    defaultId: 0,
  });
  if (urls.length > 0 && response === 0) await clipboard.writeText(urls[0]!);
}

/** Code de vérification du poste principal (RT3-03), dérivé de l'empreinte annoncée par le serveur. */
function currentCode(): string | null {
  const fp = server?.info.caFingerprint;
  return fp ? verificationCode(fp) : null;
}

function createTray(current: PrincipalConfig): void {
  const file = join(DIST, 'icons', process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png');
  tray = new Tray(existsSync(file) ? nativeImage.createFromPath(file) : nativeImage.createEmpty());
  tray.setToolTip(`${APP_NAME} — poste principal`);
  const render = (autoStart: boolean): void => {
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Ouvrir Gestion du stock', click: showMainWindow },
        { label: 'Adresse pour les autres postes…', click: () => void showAddresses() },
        {
          label: `Code de vérification : ${currentCode() ?? 'au démarrage du stock'}`,
          enabled: false,
        },
        { type: 'separator' },
        {
          label: 'Lancer à l’ouverture de session',
          type: 'checkbox',
          checked: autoStart,
          click: (item) => {
            const next: PrincipalConfig = { ...current, autoStart: item.checked };
            saveConfig(app.getPath('userData'), next);
            config = next;
            setAutoStart(next.autoStart);
            render(next.autoStart);
          },
        },
        { type: 'separator' },
        ...updateMenuItems(),
        { type: 'separator' },
        { label: 'Quitter (arrête le stock pour tous les postes)', click: () => app.quit() },
      ]),
    );
  };
  render(current.autoStart);
  refreshTray = () => render(config?.mode === 'principal' ? config.autoStart : current.autoStart);
  if (process.platform !== 'darwin') tray.on('click', showMainWindow);
}

// ---------------------------------------------------------------- modes

/** Commande du serveur et empreinte attendue de l'exécutable (RT3-07). */
function serverCommand(): { command: ServerCommand; expectedSha256: string | null } {
  let command = resolveServerCommand({
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    repoRoot: join(DIST, '..', '..'),
    platform: process.platform,
    exists: existsSync,
  });
  if (__GS_TEST_HOOKS__ && SMOKE && process.env.GS_DESKTOP_SMOKE_SERVER) {
    command = { command: process.env.GS_DESKTOP_SMOKE_SERVER, args: [] };
  }
  // Paquet : empreinte obligatoire. Développement : vérifiée si l'exécutable a été construit avant.
  const embedded = __GS_SERVER_SHA256__;
  if (app.isPackaged) return { command, expectedSha256: embedded };
  return { command, expectedSha256: command.args.length === 0 && embedded ? embedded : null };
}

async function startPrincipal(current: PrincipalConfig, hidden: boolean): Promise<void> {
  const userData = app.getPath('userData');
  const dataDir = join(userData, 'donnees');
  const { command, expectedSha256 } = serverCommand();
  server = new ServerProcess({
    command,
    args: serverArgs(dataDir, current.httpPort, current.httpsPort),
    httpPort: current.httpPort,
    httpsPort: current.httpsPort,
    dataDir,
    expectedSha256,
    logFile: join(userData, 'journaux', 'serveur.log'),
    onFatal: (lines) => {
      // Jamais de fenêtre laissée sur une adresse que notre serveur ne sert plus (RT3-01).
      mainWindow?.destroy();
      fail(`Le serveur du stock s’est arrêté et n’a pas pu redémarrer.\n\n${lines}`);
    },
  });
  createTray(current);
  if (!__GS_TEST_HOOKS__ || !SMOKE) setAutoStart(current.autoStart);
  let caPem: string;
  try {
    ({ caPem } = await server.start());
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    fail(
      'Le serveur du stock n’a pas pu démarrer.\n\n' +
        'Si l’ancienne version (service « Gestion du stock ») est encore installée sur ce PC, utilisez Fichier › Changer de mode et choisissez « Se connecter au serveur déjà installé ».\n\n' +
        `Détail : ${detail}\nJournal : ${join(userData, 'journaux', 'serveur.log')}`,
    );
    if (!__GS_TEST_HOOKS__ || !SMOKE) await changeMode();
    return;
  }
  // RT3-01 : la fenêtre ne fait confiance, pour 127.0.0.1, qu'à la CA de NOTRE serveur.
  pinCa({ host: LOCAL_HOST, caPem });
  refreshTray?.(); // code de vérification désormais connu
  if (!hidden) showMainWindow();
}

async function startMode(current: DesktopConfig, hidden: boolean): Promise<void> {
  config = current;
  setAppOrigin(appOrigin(current));
  if (current.mode === 'principal') {
    pinCa(null);
    await startPrincipal(current, hidden);
  } else {
    pinCa({ host: current.host, caPem: current.caPem });
    showMainWindow();
  }
}

/** Test de démarrage : poste principal (défaut) ou configuration fournie (poste secondaire). */
function smokeConfig(): DesktopConfig {
  const provided = process.env.GS_DESKTOP_SMOKE_CONFIG;
  if (provided) {
    const parsed = parseDesktopConfig(JSON.parse(provided));
    if (!parsed) throw new Error('GS_DESKTOP_SMOKE_CONFIG invalide');
    return parsed;
  }
  return {
    version: 1,
    mode: 'principal',
    autoStart: false,
    httpPort: Number(process.env.GS_DESKTOP_SMOKE_HTTP_PORT ?? 18080),
    httpsPort: Number(process.env.GS_DESKTOP_SMOKE_HTTPS_PORT ?? 18443),
  };
}

// ---------------------------------------------------------------- cycle de vie

/**
 * RT3-05 : application installée lancée avec un argument non prévu (`--remote-debugging-port`,
 * `--js-flags`, `--proxy-server`…) → message et sortie immédiate, avant `ready` (le serveur
 * DevTools n'est pas encore ouvert et aucune fenêtre n'existe).
 */
function launchRefusal(): string | null {
  if (!app.isPackaged) return null;
  const refused = [
    ...refusedArguments(process.argv.slice(1), {
      platform: process.platform,
      testHooks: __GS_TEST_HOOKS__,
    }),
    ...DANGEROUS_SWITCHES.filter((name) => app.commandLine.hasSwitch(name)).map((n) => `--${n}`),
  ];
  if (refused.length === 0) return null;
  const shown = [...new Set(refused)].map((a) => a.slice(0, 60)).join(' ');
  return `Lancement refusé : argument(s) non autorisé(s) pour des raisons de sécurité (${shown}).\n\nUtilisez le raccourci « ${APP_NAME} » du menu Démarrer, du Dock ou du bureau. Si ce message apparaît à chaque ouverture, réinstallez l’application.`;
}

const refusal = launchRefusal();
if (refusal) {
  process.stderr.write(`GS_DESKTOP_LAUNCH_REFUSED ${refusal}\n`);
  // Boîte d'erreur (modale, avant `ready`) sauf en intégration continue, sans personne pour la fermer.
  if (process.env.CI !== 'true') dialog.showErrorBox(APP_NAME, refusal);
  app.exit(3);
} else {
  registerWizardScheme();
  if (__GS_TEST_HOOKS__ && SMOKE && process.env.GS_DESKTOP_USER_DATA) {
    app.setPath('userData', process.env.GS_DESKTOP_USER_DATA);
  } else if (!app.isPackaged) {
    // Développement : jamais les données de l'application installée.
    app.setPath('userData', join(app.getPath('appData'), `${APP_NAME} (développement)`));
  }

  if (!app.requestSingleInstanceLock()) {
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (wizardWindow) wizardWindow.focus();
      else showMainWindow();
    });

    app.on('before-quit', (event) => {
      quitting = true;
      if (server && !serverStopped) {
        event.preventDefault();
        void server.stop().finally(() => {
          serverStopped = true;
          app.quit();
        });
      }
    });

    // Mise à jour prête : lancée après l'arrêt du serveur, juste avant la sortie (ADR 0081).
    app.on('will-quit', (event) => {
      const launching = runPendingInstall();
      if (!launching) return;
      event.preventDefault();
      void launching.finally(() => app.exit(0));
    });

    app.on('window-all-closed', () => {
      if (config?.mode === 'principal' && !quitting) return; // reste dans la zone de notification
      if (!config && wizardWindow === null) app.quit();
      if (config && config.mode !== 'principal') app.quit();
    });

    app.on('activate', () => {
      if (config && !wizardWindow) showMainWindow();
    });

    void app.whenReady().then(async () => {
      installGlobalGuards();
      serveWizardFiles(join(DIST, 'assistant'));
      buildAppMenu();
      if (__GS_TEST_HOOKS__ && SMOKE && process.env.GS_DESKTOP_SMOKE_MAJ_URL) {
        setTimeout(() => fail('délai dépassé'), SMOKE_TIMEOUT_MS).unref();
        process.stdout.write(`GS_DESKTOP_SMOKE_MAJ ${await smokeUpdate()}\n`);
        app.exit(0);
        return;
      }
      if (__GS_TEST_HOOKS__ && SMOKE) {
        setTimeout(() => fail('délai dépassé'), SMOKE_TIMEOUT_MS).unref();
        await startMode(smokeConfig(), false);
        return;
      }
      startUpdater({
        isPrincipal: () => config?.mode === 'principal',
        window: () => mainWindow,
        setStatus: (text) => tray?.setToolTip(text ?? `${APP_NAME} — poste principal`),
        refreshMenus: () => {
          buildAppMenu();
          refreshTray?.();
        },
      });
      const saved = loadConfig(app.getPath('userData'));
      if (saved) {
        await startMode(saved, launchedHidden(process.argv));
        return;
      }
      registerWizardHandlers((chosen) => {
        saveConfig(app.getPath('userData'), chosen);
        const win = wizardWindow;
        wizardWindow = null;
        void startMode(chosen, false).then(() => win?.destroy());
      });
      wizardWindow = createWizardWindow(join(DIST, 'preload.cjs'), iconPath());
      wizardWindow.on('closed', () => {
        if (wizardWindow) {
          wizardWindow = null;
          if (!config) app.quit();
        }
      });
    });
  }
}
