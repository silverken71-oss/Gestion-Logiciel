/**
 * Mises à jour (ADR 0081) — logique pure, testée : versions, manifeste signé, noms de fichiers
 * attendus, adresses autorisées, choix de la version à proposer.
 *
 * Rien de ce qui vient du réseau n'est utilisé tel quel comme chemin ou nom de fichier : les noms
 * attendus sont calculés ici à partir de la version et de la plateforme, puis comparés à ceux du
 * manifeste signé ; les adresses de téléchargement sont construites localement.
 */
import { parseSshPublicKey, SshSigError, verifySshSig, type SshPublicKey } from './sshsig.js';

export const APP_ID = 'fr.gestion-stock.bureau';
export const MANIFEST_NAME = 'mise-a-jour.json';
export const SIGNATURE_NAME = `${MANIFEST_NAME}.sig`;
export const SIGNATURE_NAMESPACE = 'gestion-stock-mise-a-jour';
export const MANIFEST_FORMAT = 1;
export const MAX_MANIFEST_BYTES = 64 * 1024;
export const MAX_SIGNATURE_BYTES = 8 * 1024;
export const MAX_RELEASES_BYTES = 2 * 1024 * 1024;
export const MAX_INSTALLER_BYTES = 600 * 1024 * 1024;
export const MAX_NOTES_CHARS = 1500;
/** Versions candidates examinées au plus par recherche (requêtes bornées). */
export const MAX_CANDIDATES = 4;

const REPO = 'silverken71-oss/Gestion-Logiciel';

/** Source des versions : GitHub (production) ; remplacée seulement par le test de démarrage. */
export interface UpdateSource {
  releasesUrl: string;
  /** Préfixe des téléchargements : `<downloadBase><étiquette>/<nom>`. */
  downloadBase: string;
  /** Page d'une version (rabattement : ouverture dans le navigateur). */
  pageBase: string;
  /** Origines HTTPS autorisées, y compris pour les redirections. */
  allowedOrigins: readonly string[];
}

export const GITHUB_SOURCE: UpdateSource = {
  // Les versions sont publiées en « pre-release » : `/releases/latest` ne les renvoie pas.
  releasesUrl: `https://api.github.com/repos/${REPO}/releases?per_page=10`,
  downloadBase: `https://github.com/${REPO}/releases/download/`,
  pageBase: `https://github.com/${REPO}/releases/tag/`,
  // Téléchargements : github.com redirige vers le stockage des fichiers joints (l'un ou l'autre
  // selon l'époque de la version).
  allowedOrigins: [
    'https://api.github.com',
    'https://github.com',
    'https://objects.githubusercontent.com',
    'https://release-assets.githubusercontent.com',
  ],
};

export const RELEASES_PAGE = `https://github.com/${REPO}/releases`;

// ---------------------------------------------------------------- versions

export type Version = readonly [number, number, number];

const VERSION_RE = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

/** Version stable `X.Y.Z` (les préversions ne sont jamais proposées). */
export function parseVersion(text: string): Version | null {
  const m = VERSION_RE.exec(text);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Étiquette de version publiée : `vX.Y.Z` ou `VX.Y.Z`. */
export function parseTag(tag: string): { tag: string; version: string } | null {
  if (!/^[vV]/.test(tag)) return null;
  const version = tag.slice(1);
  return parseVersion(version) ? { tag, version } : null;
}

export function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  return 0;
}

// ---------------------------------------------------------------- plateformes

export type PlatformKey = 'win-x64' | 'mac-arm64' | 'mac-x64' | 'linux-x64';
export const PLATFORM_KEYS: readonly PlatformKey[] = [
  'win-x64',
  'mac-arm64',
  'mac-x64',
  'linux-x64',
];

export function platformKey(platform: NodeJS.Platform, arch: string): PlatformKey | null {
  if (platform === 'win32' && arch === 'x64') return 'win-x64';
  if (platform === 'darwin' && (arch === 'arm64' || arch === 'x64')) return `mac-${arch}`;
  if (platform === 'linux' && arch === 'x64') return 'linux-x64';
  return null;
}

/**
 * Nom du fichier publié pour une plateforme (`artifactName` d'electron-builder) : NSIS sous
 * Windows, zip sous macOS (le DMG n'est pas utilisable sans intervention), AppImage sous Linux.
 * Doit rester identique à `scripts/manifeste-mise-a-jour.mjs` (test croisé).
 */
export function expectedAssetName(version: string, key: PlatformKey): string {
  const base = `GestionStock-Application-${version}`;
  switch (key) {
    case 'win-x64':
      return `${base}-win-x64.exe`;
    case 'mac-arm64':
      return `${base}-mac-arm64.zip`;
    case 'mac-x64':
      return `${base}-mac-x64.zip`;
    case 'linux-x64':
      return `${base}-linux-x86_64.AppImage`;
  }
}

// ---------------------------------------------------------------- adresses

/** Adresse autorisée : HTTPS, sans identifiants, origine (hôte ET port) en liste blanche. */
export function isAllowedUrl(url: string, allowedOrigins: readonly string[]): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  return allowedOrigins.includes(u.origin);
}

/** Adresse d'un fichier d'une version, construite localement (étiquette et nom déjà validés). */
export function assetUrl(source: UpdateSource, tag: string, name: string): string {
  if (!parseTag(tag) || !/^[A-Za-z0-9._-]+$/.test(name)) throw new Error('nom refusé');
  return `${source.downloadBase}${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

export function releasePageUrl(source: UpdateSource, tag: string): string {
  return parseTag(tag) ? `${source.pageBase}${encodeURIComponent(tag)}` : RELEASES_PAGE;
}

// ---------------------------------------------------------------- liste des versions

/** Étiquettes publiées (ni brouillon) strictement supérieures à `current`, de la plus récente. */
export function candidateTags(releases: unknown, current: string): string[] {
  const cur = parseVersion(current);
  if (!cur || !Array.isArray(releases)) return [];
  const found: { tag: string; v: Version }[] = [];
  for (const r of releases.slice(0, 100)) {
    if (typeof r !== 'object' || r === null) continue;
    const { tag_name: tagName, draft } = r as Record<string, unknown>;
    if (typeof tagName !== 'string' || draft === true) continue;
    const parsed = parseTag(tagName);
    if (!parsed) continue;
    const v = parseVersion(parsed.version)!;
    if (compareVersions(v, cur) <= 0) continue; // jamais de retour en arrière ni de réinstallation
    if (found.some((f) => compareVersions(f.v, v) === 0)) continue;
    found.push({ tag: tagName, v });
  }
  return found
    .sort((a, b) => compareVersions(b.v, a.v))
    .slice(0, MAX_CANDIDATES)
    .map((f) => f.tag);
}

// ---------------------------------------------------------------- manifeste

export interface ManifestFile {
  nom: string;
  taille: number;
  sha256: string;
}

export interface Manifest {
  format: 1;
  application: string;
  version: string;
  date: string;
  notes: string;
  fichiers: Partial<Record<PlatformKey, ManifestFile>>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Texte affichable : sans caractères de contrôle (hors saut de ligne), longueur bornée. */
export function cleanNotes(text: string): string {
  const cleaned = text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '');
  return cleaned.length > MAX_NOTES_CHARS ? `${cleaned.slice(0, MAX_NOTES_CHARS - 1)}…` : cleaned;
}

/** Manifeste validé (déjà authentifié par sa signature), ou erreur explicite. */
export function parseManifest(raw: unknown): Manifest {
  if (!isRecord(raw)) throw new Error('manifeste : objet attendu');
  if (raw.format !== MANIFEST_FORMAT) throw new Error('manifeste : format inconnu');
  if (raw.application !== APP_ID) throw new Error('manifeste : autre application');
  if (typeof raw.version !== 'string' || !parseVersion(raw.version)) {
    throw new Error('manifeste : version invalide');
  }
  if (typeof raw.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)) {
    throw new Error('manifeste : date invalide');
  }
  if (typeof raw.notes !== 'string') throw new Error('manifeste : notes invalides');
  if (!isRecord(raw.fichiers)) throw new Error('manifeste : fichiers absents');
  const fichiers: Partial<Record<PlatformKey, ManifestFile>> = {};
  for (const [key, entry] of Object.entries(raw.fichiers)) {
    if (!(PLATFORM_KEYS as readonly string[]).includes(key)) {
      throw new Error(`manifeste : plateforme inconnue ${key.slice(0, 20)}`);
    }
    const k = key as PlatformKey;
    if (!isRecord(entry)) throw new Error(`manifeste : entrée ${k} invalide`);
    const { nom, taille, sha256 } = entry;
    if (nom !== expectedAssetName(raw.version, k)) {
      throw new Error(`manifeste : nom de fichier inattendu pour ${k}`);
    }
    if (typeof taille !== 'number' || !Number.isSafeInteger(taille) || taille <= 0) {
      throw new Error(`manifeste : taille invalide pour ${k}`);
    }
    if (taille > MAX_INSTALLER_BYTES) throw new Error(`manifeste : fichier trop volumineux (${k})`);
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
      throw new Error(`manifeste : empreinte invalide pour ${k}`);
    }
    fichiers[k] = { nom, taille, sha256 };
  }
  return {
    format: 1,
    application: APP_ID,
    version: raw.version,
    date: raw.date,
    notes: cleanNotes(raw.notes),
    fichiers,
  };
}

/**
 * Authentifie puis valide le manifeste d'une étiquette : signature SSHSIG de la clé embarquée
 * (namespace exact), version du manifeste = version de l'étiquette.
 */
export function verifyManifest(
  manifestBytes: Uint8Array,
  signature: string,
  key: SshPublicKey,
  tag: string,
): Manifest {
  try {
    verifySshSig(manifestBytes, signature, key, SIGNATURE_NAMESPACE);
  } catch (err) {
    throw new Error(
      `signature refusée (${err instanceof SshSigError ? err.message : 'illisible'})`,
      { cause: err },
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(manifestBytes).toString('utf8'));
  } catch {
    throw new Error('manifeste illisible');
  }
  const manifest = parseManifest(raw);
  const parsed = parseTag(tag);
  if (!parsed || parsed.version !== manifest.version) {
    throw new Error(`version du manifeste (${manifest.version}) différente de l’étiquette`);
  }
  return manifest;
}

// ---------------------------------------------------------------- recherche

export class HttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`réponse HTTP ${status}`);
  }
}

/** Téléchargement en mémoire, borné (le réseau réel est dans `update-net.ts`). */
export type FetchBytes = (url: string, maxBytes: number) => Promise<Uint8Array>;

export interface AvailableUpdate {
  version: string;
  tag: string;
  date: string;
  notes: string;
  file: ManifestFile & { url: string };
  pageUrl: string;
}

export interface CheckResult {
  update: AvailableUpdate | null;
  /** Versions écartées et raisons (journal). */
  rejected: string[];
}

export interface CheckOptions {
  current: string;
  platform: PlatformKey;
  publicKey: string;
  source: UpdateSource;
  fetchBytes: FetchBytes;
}

/**
 * Plus haute version strictement supérieure à `current` qui possède un manifeste signé valide
 * contenant un fichier pour cette plateforme. Les versions invalides sont écartées (et
 * journalisées) ; une erreur réseau sur la liste des versions est propagée.
 */
export async function findUpdate(options: CheckOptions): Promise<CheckResult> {
  const key = parseSshPublicKey(options.publicKey);
  const { source, fetchBytes } = options;
  const list = await fetchBytes(source.releasesUrl, MAX_RELEASES_BYTES);
  let releases: unknown;
  try {
    releases = JSON.parse(Buffer.from(list).toString('utf8'));
  } catch {
    throw new Error('liste des versions illisible');
  }
  const rejected: string[] = [];
  for (const tag of candidateTags(releases, options.current)) {
    try {
      const manifestBytes = await fetchBytes(
        assetUrl(source, tag, MANIFEST_NAME),
        MAX_MANIFEST_BYTES,
      );
      const sigBytes = await fetchBytes(assetUrl(source, tag, SIGNATURE_NAME), MAX_SIGNATURE_BYTES);
      const manifest = verifyManifest(
        manifestBytes,
        Buffer.from(sigBytes).toString('utf8'),
        key,
        tag,
      );
      const file = manifest.fichiers[options.platform];
      if (!file) throw new Error(`aucun fichier pour ${options.platform}`);
      return {
        update: {
          version: manifest.version,
          tag,
          date: manifest.date,
          notes: manifest.notes,
          file: { ...file, url: assetUrl(source, tag, file.nom) },
          pageUrl: releasePageUrl(source, tag),
        },
        rejected,
      };
    } catch (err) {
      const reason =
        err instanceof HttpStatusError && err.status === 404
          ? 'manifeste signé absent'
          : err instanceof Error
            ? err.message
            : String(err);
      rejected.push(`${tag} : ${reason}`);
    }
  }
  return { update: null, rejected };
}
