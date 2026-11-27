/**
 * Jeton d'installation (§5.2, ENF-06) : 128 bits base32 dans `data/setup-token.txt` (0600),
 * créé au premier démarrage tant qu'aucun compte n'existe, affiché par l'installateur ou
 * `gestion-stock print-setup-token`, exigé par `POST /setup` hors boucle locale, détruit après succès.
 */
import { chmodSync, closeSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { setupToken } from '../../crypto/tokens.js';

export const SETUP_TOKEN_FILE = 'setup-token.txt';
const TOKEN_FORMAT = /^[A-Z2-7]{26}$/;

export interface SetupTokenStore {
  /** Jeton courant, ou `null` s'il n'existe pas (ou est illisible). */
  read(): string | null;
  /** Détruit le jeton (usage unique). */
  consume(): void;
}

export interface FileSetupTokenStore extends SetupTokenStore {
  readonly path: string;
  /** Crée le jeton s'il n'existe pas et le renvoie. */
  ensure(): string;
}

export function createFileSetupTokenStore(dataDir: string): FileSetupTokenStore {
  const path = join(dataDir, SETUP_TOKEN_FILE);
  const store: FileSetupTokenStore = {
    path,
    read() {
      try {
        const value = readFileSync(path, 'utf8').trim();
        return TOKEN_FORMAT.test(value) ? value : null;
      } catch {
        return null;
      }
    },
    consume() {
      rmSync(path, { force: true });
    },
    ensure() {
      const existing = store.read();
      if (existing) return existing;
      const token = setupToken();
      rmSync(path, { force: true });
      const fd = openSync(path, 'wx', 0o600);
      try {
        writeSync(fd, `${token}\n`);
      } finally {
        closeSync(fd);
      }
      if (process.platform !== 'win32') chmodSync(path, 0o600);
      return token;
    },
  };
  return store;
}

/** Jeton en mémoire (tests). */
export function createMemorySetupTokenStore(initial: string | null): SetupTokenStore {
  let token = initial;
  return {
    read: () => token,
    consume: () => {
      token = null;
    },
  };
}
