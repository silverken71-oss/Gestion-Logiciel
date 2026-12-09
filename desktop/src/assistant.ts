/**
 * Assistant de premier lancement : fenêtre locale (`gs-app://assistant`, fichiers de l'ASAR) et
 * gestionnaires IPC. Chaque message vérifie que l'expéditeur est bien la page de l'assistant
 * (checklist Electron n° 17) et revalide ses arguments ; la CA téléchargée reste dans le processus
 * principal : la page ne renvoie que l'empreinte confirmée par l'utilisateur.
 */
import { existsSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { BrowserWindow, ipcMain, protocol, type IpcMainInvokeEvent } from 'electron';
import { DEFAULT_HTTP_PORT, DEFAULT_HTTPS_PORT, parseServerAddress } from './address.js';
import { CHANNELS, type EtatAssistant, type ReponseCa, type ReponseSimple } from './channels.js';
import type { DesktopConfig } from './config.js';
import { candidateHosts } from './discovery.js';
import { detectLegacyService } from './legacy.js';
import { WIZARD_ORIGIN } from './navigation.js';
import { checkHttps, discover, fetchCa, localHealthy } from './net-client.js';
import { groupFingerprint, sameFingerprint } from './pinning.js';
import { allowOrigin } from './security.js';

export const WIZARD_SCHEME = 'gs-app';
const WIZARD_HOST = 'assistant';
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

/** Avant `app.ready` : schéma standard et sécurisé (pas de `file://`, checklist n° 18). */
export function registerWizardScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: WIZARD_SCHEME, privileges: { standard: true, secure: true } },
  ]);
}

/** Sert uniquement les fichiers du dossier de l'assistant, avec une CSP stricte. */
export function serveWizardFiles(root: string): void {
  protocol.handle(WIZARD_SCHEME, (request) => {
    const url = new URL(request.url);
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const file = normalize(join(root, rel));
    const type = MIME[extname(file)];
    if (url.host !== WIZARD_HOST || !file.startsWith(root + sep) || !type || !existsSync(file)) {
      return new Response('Introuvable', { status: 404 });
    }
    return new Response(readFileSync(file), {
      status: 200,
      headers: {
        'content-type': type,
        'content-security-policy':
          "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        'x-content-type-options': 'nosniff',
      },
    });
  });
}

export function createWizardWindow(preload: string, icon: string | undefined): BrowserWindow {
  const win = new BrowserWindow({
    width: 760,
    height: 640,
    minWidth: 560,
    minHeight: 520,
    title: 'Gestion du stock — Première utilisation',
    show: false,
    autoHideMenuBar: true,
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  allowOrigin(win.webContents, WIZARD_ORIGIN);
  win.once('ready-to-show', () => win.show());
  void win.loadURL(`${WIZARD_ORIGIN}/index.html`);
  return win;
}

function fromWizard(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? '';
  return url.startsWith(`${WIZARD_ORIGIN}/`);
}

const REFUS: ReponseSimple = { ok: false, erreur: 'Requête refusée.' };

/** Enregistre les gestionnaires ; `onChosen` reçoit la configuration validée. */
export function registerWizardHandlers(onChosen: (config: DesktopConfig) => void): void {
  /** CA téléchargées en attente de confirmation, par hôte normalisé. */
  const pending = new Map<string, { pem: string; fingerprint: string }>();

  ipcMain.handle(CHANNELS.etat, async (event): Promise<EtatAssistant | ReponseSimple> => {
    if (!fromWizard(event)) return REFUS;
    const serviceExistant = detectLegacyService(process.platform, process.env, existsSync);
    const serviceActif = serviceExistant && (await localHealthy(DEFAULT_HTTP_PORT));
    return { plateforme: process.platform, serviceExistant, serviceActif };
  });

  ipcMain.handle(CHANNELS.principal, (event, autoStart: unknown): ReponseSimple => {
    if (!fromWizard(event)) return REFUS;
    onChosen({
      version: 1,
      mode: 'principal',
      autoStart: autoStart !== false,
      httpPort: DEFAULT_HTTP_PORT,
      httpsPort: DEFAULT_HTTPS_PORT,
    });
    return { ok: true };
  });

  ipcMain.handle(CHANNELS.serviceLocal, (event): ReponseSimple => {
    if (!fromWizard(event)) return REFUS;
    onChosen({ version: 1, mode: 'service-local', httpPort: DEFAULT_HTTP_PORT });
    return { ok: true };
  });

  ipcMain.handle(CHANNELS.rechercher, async (event): Promise<string[]> => {
    if (!fromWizard(event)) return [];
    return discover(candidateHosts(networkInterfaces()), DEFAULT_HTTP_PORT);
  });

  ipcMain.handle(CHANNELS.ca, async (event, adresse: unknown): Promise<ReponseCa> => {
    if (!fromWizard(event) || typeof adresse !== 'string')
      return { ok: false, erreur: 'Requête refusée.' };
    const parsed = parseServerAddress(adresse);
    if (!parsed.ok) return { ok: false, erreur: parsed.error };
    const ca = await fetchCa(parsed.address);
    if (!ca.ok) return { ok: false, erreur: ca.error };
    pending.set(parsed.address.host, { pem: ca.pem, fingerprint: ca.fingerprint });
    return {
      ok: true,
      hote: parsed.address.host,
      empreinte: ca.fingerprint,
      groupes: groupFingerprint(ca.fingerprint),
    };
  });

  ipcMain.handle(
    CHANNELS.confirmer,
    async (event, adresse: unknown, empreinte: unknown): Promise<ReponseSimple> => {
      if (!fromWizard(event) || typeof adresse !== 'string' || typeof empreinte !== 'string') {
        return REFUS;
      }
      const parsed = parseServerAddress(adresse);
      if (!parsed.ok) return { ok: false, erreur: parsed.error };
      const ca = pending.get(parsed.address.host);
      if (!ca || !sameFingerprint(ca.fingerprint, empreinte)) {
        return { ok: false, erreur: 'Empreinte inattendue : recommencez la connexion.' };
      }
      if (!(await checkHttps(parsed.address, ca.pem))) {
        return {
          ok: false,
          erreur:
            'Connexion sécurisée impossible avec ce certificat. Utilisez le nom du poste affiché dans l’écran Système du poste principal.',
        };
      }
      pending.clear();
      onChosen({
        version: 1,
        mode: 'secondaire',
        host: parsed.address.host,
        httpsPort: parsed.address.httpsPort,
        caPem: ca.pem,
        caFingerprint: ca.fingerprint,
      });
      return { ok: true };
    },
  );
}
