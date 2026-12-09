/**
 * Durcissement Electron (checklist officielle « Electron Security ») appliqué à TOUS les
 * contenus web : navigation limitée à l'origine autorisée, nouvelles fenêtres refusées (liens
 * http(s) externes ouverts dans le navigateur du système), `<webview>` interdit, permissions
 * refusées par défaut, épinglage de la CA du cabinet limité à l'hôte du poste principal.
 */
import { app, session, shell, type Session, type WebContents } from 'electron';
import { externalLinkToOpen, isAllowedNavigation, isPermissionAllowed } from './navigation.js';
import { decideCertificate, type PinnedCa } from './pinning.js';

/** Origines autorisées par contenu (assistant ou application). */
const allowedOrigins = new WeakMap<WebContents, string>();
let appOrigin: string | null = null;

export function allowOrigin(contents: WebContents, origin: string): void {
  allowedOrigins.set(contents, origin);
}

/** Origine du serveur (seule à recevoir la caméra et le presse-papiers). */
export function setAppOrigin(origin: string | null): void {
  appOrigin = origin;
}

function openExternal(url: string, origin: string | undefined): void {
  const target = externalLinkToOpen(url, origin ?? 'gs-app://aucune');
  if (target) void shell.openExternal(target);
}

function guardContents(contents: WebContents): void {
  const onNavigate = (event: Electron.Event, url: string): void => {
    const origin = allowedOrigins.get(contents);
    if (origin && isAllowedNavigation(url, origin)) return;
    event.preventDefault();
    openExternal(url, origin);
  };
  contents.on('will-navigate', onNavigate);
  contents.on('will-redirect', onNavigate);
  contents.on('will-frame-navigate', (details) => {
    const origin = allowedOrigins.get(contents);
    if (!origin || !isAllowedNavigation(details.url, origin)) details.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    openExternal(url, allowedOrigins.get(contents));
    return { action: 'deny' };
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
}

function guardSession(target: Session): void {
  target.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const mediaTypes = 'mediaTypes' in details ? (details.mediaTypes ?? []) : [];
    callback(isPermissionAllowed(permission, details.requestingUrl, appOrigin, { mediaTypes }));
  });
  target.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) => {
    // Vérification (pas de demande) : `unknown` = énumération des caméras, sans accès au flux.
    const type = details.mediaType === 'unknown' ? 'video' : details.mediaType;
    return isPermissionAllowed(permission, requestingOrigin, appOrigin, {
      mediaTypes: type ? [type] : [],
    });
  });
  target.setDevicePermissionHandler(() => false);
  // Périphériques WebHID / série / USB : sélection toujours annulée.
  target.on('select-hid-device', (event, _details, callback) => {
    event.preventDefault();
    callback(null);
  });
  target.on('select-serial-port', (event, _ports, _contents, callback) => {
    event.preventDefault();
    callback('');
  });
  target.on('select-usb-device', (event, _details, callback) => {
    event.preventDefault();
    callback();
  });
}

/** À appeler une fois, au démarrage, avant toute fenêtre. */
export function installGlobalGuards(): void {
  app.on('web-contents-created', (_event, contents) => guardContents(contents));
  guardSession(session.defaultSession);
  // Aucune requête hors serveur : le correcteur téléchargerait ses dictionnaires chez Google.
  session.defaultSession.setSpellCheckerEnabled(false);
  session.defaultSession.setSpellCheckerDictionaryDownloadURL('https://localhost.invalid/');
}

/**
 * Épinglage : pour l'hôte épinglé, certificat accepté seulement s'il est émis par la CA du
 * cabinet ; autres hôtes : vérification normale de Chromium (`-3`), jamais désactivée.
 */
export function pinCa(pin: PinnedCa | null): void {
  session.defaultSession.setCertificateVerifyProc((request, callback) => {
    callback(decideCertificate(request.hostname, request.certificate.data, pin));
  });
}
