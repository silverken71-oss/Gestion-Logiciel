/**
 * Mises à jour de l'application (ADR 0081, demande du client) : recherche au démarrage puis
 * toutes les 24 h (désactivable) ou à la demande, fenêtre native en français, téléchargement,
 * vérification (manifeste signé SSHSIG, taille, SHA-256), installation puis redémarrage.
 *
 * Une seule recherche / mise à jour à la fois. Recherche désactivée (aucune requête) si aucune
 * clé publique n'est embarquée (`packaging/cle-mise-a-jour.pub`).
 */
import { appendFileSync, mkdirSync, statSync, truncateSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { join } from 'node:path';
import { app, dialog, session, type BrowserWindow, type Session } from 'electron';
import { askOpenExternal } from './security.js';
import {
  findUpdate,
  GITHUB_SOURCE,
  platformKey,
  RELEASES_PAGE,
  type AvailableUpdate,
  type UpdateSource,
} from './update-manifest.js';
import { downloadFile, fetchBytes, type NetOptions } from './update-net.js';
import {
  cleanMacLeftovers,
  cleanWorkDirs,
  createWorkDir,
  InstallUnavailable,
  prepareInstall,
  type PreparedInstall,
} from './update-install.js';
import { loadUpdatePrefs, saveUpdatePrefs, type UpdatePrefs } from './update-prefs.js';
import { embeddedKeyLine } from './sshsig.js';

const APP_NAME = 'Gestion du stock';
const FIRST_CHECK_DELAY_MS = 30_000;
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MAX_LOG_BYTES = 1024 * 1024;

export interface UpdaterHost {
  isPrincipal(): boolean;
  window(): BrowserWindow | null;
  setStatus(text: string | null): void;
  /** Réglages modifiés : reconstruire les menus. */
  refreshMenus(): void;
}

let host: UpdaterHost | null = null;
let busy = false;
let pending: PreparedInstall | null = null;
let netSession: Session | null = null;

/** Clé publique embarquée à la construction (`null` : fonction désactivée). */
function publicKey(): string | null {
  if (__GS_TEST_HOOKS__ && process.env.GS_DESKTOP_SMOKE_MAJ_CLE) {
    return process.env.GS_DESKTOP_SMOKE_MAJ_CLE;
  }
  try {
    return embeddedKeyLine(__GS_UPDATE_PUBLIC_KEY__);
  } catch {
    return null;
  }
}

export function updatesConfigured(): boolean {
  return publicKey() !== null && platformKey(process.platform, process.arch) !== null;
}

function userData(): string {
  return app.getPath('userData');
}

export function prefs(): UpdatePrefs {
  return loadUpdatePrefs(userData());
}

function log(line: string): void {
  try {
    const dir = join(userData(), 'journaux');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'mise-a-jour.log');
    try {
      if (statSync(file).size > MAX_LOG_BYTES) truncateSync(file, 0);
    } catch {
      /* fichier absent */
    }
    appendFileSync(file, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
  } catch {
    /* journal facultatif */
  }
}

function source(): UpdateSource {
  if (__GS_TEST_HOOKS__ && process.env.GS_DESKTOP_SMOKE_MAJ_URL) {
    const base = process.env.GS_DESKTOP_SMOKE_MAJ_URL;
    return {
      releasesUrl: `${base}releases`,
      downloadBase: `${base}download/`,
      pageBase: `${base}tag/`,
      allowedOrigins: [new URL(base).origin],
    };
  }
  return GITHUB_SOURCE;
}

/**
 * Session réseau dédiée, en mémoire (aucun cookie ni cache persistant), vérification TLS de
 * Chromium (magasin du système). Construction de test seulement : certificat du faux serveur
 * de versions accepté par son empreinte.
 */
function netOptions(): NetOptions {
  if (!netSession) {
    netSession = session.fromPartition('gs-mise-a-jour', { cache: false });
    netSession.setSpellCheckerEnabled(false);
    const testCert = __GS_TEST_HOOKS__ ? process.env.GS_DESKTOP_SMOKE_MAJ_CERT : undefined;
    if (__GS_TEST_HOOKS__ && testCert) {
      netSession.setCertificateVerifyProc((request, callback) => {
        const fp = new X509Certificate(request.certificate.data).fingerprint256;
        callback(request.hostname === '127.0.0.1' && fp === testCert ? 0 : -2);
      });
    }
  }
  return { session: netSession, allowedOrigins: source().allowedOrigins };
}

async function check(): Promise<{ update: AvailableUpdate | null; rejected: string[] }> {
  const key = publicKey();
  const platform = platformKey(process.platform, process.arch);
  if (!key || !platform) return { update: null, rejected: [] };
  const opts = netOptions();
  const result = await findUpdate({
    current: app.getVersion(),
    platform,
    publicKey: key,
    source: source(),
    fetchBytes: (url, max) => fetchBytes(opts, url, max),
  });
  for (const r of result.rejected) log(`version écartée : ${r}`);
  return result;
}

// ---------------------------------------------------------------- dialogues

async function message(options: Electron.MessageBoxOptions): Promise<number> {
  const parent = host?.window() ?? null;
  const { response } =
    parent && parent.isVisible()
      ? await dialog.showMessageBox(parent, options)
      : await dialog.showMessageBox(options);
  return response;
}

async function offerPage(title: string, detail: string, url: string): Promise<void> {
  const response = await message({
    type: 'warning',
    title: APP_NAME,
    message: title,
    detail: `${detail}\n\nVous pouvez télécharger la nouvelle version depuis sa page de publication et l’installer par-dessus l’ancienne (vos données sont conservées).`,
    buttons: ['Ouvrir la page de téléchargement', 'Fermer'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (response === 0) await askOpenExternal(url, host?.window() ?? null);
}

function setProgress(fraction: number | null): void {
  const win = host?.window();
  if (win && !win.isDestroyed()) win.setProgressBar(fraction ?? -1);
  host?.setStatus(
    fraction === null ? null : `Téléchargement de la mise à jour : ${Math.floor(fraction * 100)} %`,
  );
}

async function propose(update: AvailableUpdate): Promise<void> {
  const notes = update.notes.trim();
  const response = await message({
    type: 'info',
    title: `${APP_NAME} — mise à jour`,
    message: `Une nouvelle version (${update.version}) de Gestion du stock est disponible. Vous utilisez la version ${app.getVersion()}.`,
    detail:
      (notes ? `Nouveautés :\n${notes}\n\n` : '') +
      (host?.isPrincipal()
        ? 'Ce PC est le poste principal : pendant la mise à jour (environ une minute), le stock sera indisponible pour les autres postes.\n\n'
        : '') +
      'L’application se fermera, installera la nouvelle version puis redémarrera. Vos données sont conservées.',
    buttons: ['Installer maintenant', 'Plus tard', 'Ignorer cette version'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (response === 2) {
    saveUpdatePrefs(userData(), { ...prefs(), versionIgnoree: update.version });
    log(`version ${update.version} ignorée par l’utilisateur`);
    return;
  }
  if (response !== 0) return;
  await install(update);
}

async function install(update: AvailableUpdate): Promise<void> {
  log(`installation de ${update.version} demandée`);
  if (!app.isPackaged) {
    return offerPage(
      'Mise à jour impossible en développement.',
      'L’installation automatique ne concerne que l’application installée.',
      update.pageUrl,
    );
  }
  try {
    const workDir = createWorkDir(userData());
    const file = join(workDir, update.file.nom);
    setProgress(0);
    await downloadFile(
      netOptions(),
      update.file.url,
      file,
      {
        size: update.file.taille,
        sha256: update.file.sha256,
      },
      (f) => setProgress(f),
    );
    setProgress(null);
    pending = await prepareInstall({
      platform: process.platform,
      file,
      version: update.version,
      size: update.file.taille,
      sha256: update.file.sha256,
      workDir,
      exePath: app.getPath('exe'),
      pid: process.pid,
      env: process.env,
      relaunch: (execPath) => app.relaunch({ execPath, args: [] }),
    });
    log(`version ${update.version} téléchargée et vérifiée ; redémarrage`);
    app.quit(); // arrêt propre du serveur (before-quit), puis `runPendingInstall` (will-quit)
  } catch (err) {
    setProgress(null);
    const reason = err instanceof Error ? err.message : String(err);
    log(`échec de la mise à jour ${update.version} : ${reason}`);
    await offerPage(
      err instanceof InstallUnavailable
        ? 'La mise à jour ne peut pas être installée automatiquement sur ce poste.'
        : 'La mise à jour n’a pas pu être téléchargée ou vérifiée.',
      `Raison : ${reason}`,
      update.pageUrl,
    );
  }
}

// ---------------------------------------------------------------- points d'entrée

/** Recherche (automatique : silencieuse sauf nouvelle version non ignorée). */
export async function checkForUpdates(manual: boolean): Promise<void> {
  if (!updatesConfigured()) {
    if (manual) {
      await offerPage(
        'La recherche des mises à jour n’est pas disponible dans cette version.',
        'Consultez la page des versions publiées.',
        RELEASES_PAGE,
      );
    }
    return;
  }
  if (busy || pending) {
    if (manual) {
      await message({
        type: 'info',
        title: APP_NAME,
        message: 'Une recherche ou une mise à jour est déjà en cours.',
        buttons: ['Fermer'],
      });
    }
    return;
  }
  busy = true;
  try {
    let result;
    try {
      result = await check();
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log(`recherche impossible : ${reason}`);
      if (manual) {
        await offerPage(
          'Impossible de vérifier s’il existe une nouvelle version.',
          `Vérifiez la connexion à Internet de ce poste.\nRaison : ${reason}`,
          RELEASES_PAGE,
        );
      }
      return;
    }
    const update = result.update;
    if (!update) {
      log(`aucune nouvelle version (installée : ${app.getVersion()})`);
      if (manual) {
        await message({
          type: 'info',
          title: APP_NAME,
          message: `Vous utilisez la dernière version (${app.getVersion()}).`,
          buttons: ['Fermer'],
        });
      }
      return;
    }
    log(`nouvelle version disponible : ${update.version}`);
    if (!manual && prefs().versionIgnoree === update.version) return;
    await propose(update);
  } finally {
    busy = false;
  }
}

export function setAutomaticChecks(enabled: boolean): void {
  saveUpdatePrefs(userData(), { ...prefs(), automatique: enabled });
  host?.refreshMenus();
}

/** À appeler une fois l'application prête. */
export function startUpdater(h: UpdaterHost): void {
  host = h;
  if (!updatesConfigured() || !app.isPackaged) return;
  setTimeout(() => {
    cleanWorkDirs(userData());
    if (process.platform === 'darwin') cleanMacLeftovers(app.getPath('exe'));
    const tick = (): void => {
      if (prefs().automatique) void checkForUpdates(false);
    };
    tick();
    setInterval(tick, CHECK_INTERVAL_MS);
  }, FIRST_CHECK_DELAY_MS);
}

/**
 * `will-quit` : lance l'installation préparée (serveur déjà arrêté). Renvoie `false` s'il n'y
 * en a pas. En cas d'échec, l'application actuelle est relancée.
 */
export function runPendingInstall(): Promise<void> | null {
  const install0 = pending;
  if (!install0) return null;
  pending = null;
  return install0.launch().catch((err: unknown) => {
    log(
      `lancement de l’installation impossible : ${err instanceof Error ? err.message : String(err)}`,
    );
    app.relaunch();
  });
}

/** Test de démarrage (construction de test) : recherche + téléchargement contre un faux serveur. */
export async function smokeUpdate(): Promise<string> {
  const out: Record<string, unknown> = { actuelle: app.getVersion() };
  try {
    const { update, rejected } = await check();
    out.rejets = rejected;
    out.version = update?.version ?? null;
    if (update) {
      const dir = createWorkDir(userData());
      try {
        await downloadFile(
          netOptions(),
          update.file.url,
          join(dir, update.file.nom),
          {
            size: update.file.taille,
            sha256: update.file.sha256,
          },
          () => undefined,
        );
        out.telechargement = 'ok';
      } catch (err) {
        out.telechargement = `erreur : ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  } catch (err) {
    out.erreur = err instanceof Error ? err.message : String(err);
  }
  return JSON.stringify(out);
}
