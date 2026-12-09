/**
 * Lancement du serveur existant par le poste principal (logique pure, testée).
 *
 * Application installée : l'exécutable unique `gestion-stock` (Node SEA, celui des installateurs
 * « service », vérifié par `verify-sea.mjs`) est embarqué dans `resources/server/` et lancé comme
 * processus enfant. En développement : le même exécutable s'il a été construit
 * (`npm run build:sea`), sinon le serveur TypeScript avec le `node` du système.
 */
import { join } from 'node:path';

export interface ServerCommand {
  command: string;
  args: string[];
}

export interface ResolveOptions {
  packaged: boolean;
  resourcesPath: string;
  repoRoot: string;
  platform: NodeJS.Platform;
  exists: (path: string) => boolean;
}

export function executableName(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'gestion-stock.exe' : 'gestion-stock';
}

export function resolveServerCommand(options: ResolveOptions): ServerCommand {
  const exe = executableName(options.platform);
  if (options.packaged) return { command: join(options.resourcesPath, 'server', exe), args: [] };
  // Copie préparée par `scripts/build.mjs` (signée sous macOS, empreinte embarquée), sinon le SEA.
  const prepared = join(options.repoRoot, 'desktop', 'build', 'server', exe);
  if (options.exists(prepared)) return { command: prepared, args: [] };
  const built = join(options.repoRoot, 'packaging', 'sea', 'dist', exe);
  if (options.exists(built)) return { command: built, args: [] };
  return {
    command: options.platform === 'win32' ? 'node.exe' : 'node',
    args: [
      '--experimental-transform-types',
      '--disable-warning=ExperimentalWarning',
      '--import',
      join(options.repoRoot, 'server', 'scripts', 'register-ts.js'),
      join(options.repoRoot, 'server', 'src', 'main.ts'),
    ],
  };
}

/** Arguments de démarrage : écoute LAN (HTTPS + CA locale, comme le service), données du poste. */
export function serverArgs(dataDir: string, httpPort: number, httpsPort: number): string[] {
  return [
    'start',
    '--data-dir',
    dataDir,
    '--lan',
    '--port',
    String(httpPort),
    '--https-port',
    String(httpsPort),
  ];
}

export interface ServerInfo {
  urls: string[];
  caFingerprint: string | null;
}

const URL_LINE = /^Adresse : (https:\/\/\S+)\s*$/;
const FINGERPRINT_LINE = /^Empreinte du certificat de la CA \(SHA-256\) : ([0-9A-F:]{95})\s*$/;

/** Lit les lignes de démarrage du serveur (adresses LAN, empreinte de la CA). */
export function readServerLine(info: ServerInfo, line: string): ServerInfo {
  const url = URL_LINE.exec(line);
  if (url?.[1] && !info.urls.includes(url[1])) return { ...info, urls: [...info.urls, url[1]] };
  const fp = FINGERPRINT_LINE.exec(line);
  if (fp?.[1]) return { ...info, caFingerprint: fp[1] };
  return info;
}
