/**
 * Commandes locales d'administration (§1, §5.2) exécutées sur le serveur, avec les droits du
 * compte système du service (accès au répertoire de données, droits 0700 / ACL) :
 *
 *   gestion-stock print-setup-token [--data-dir <dir>]
 *   gestion-stock reset-admin <identifiant> [--data-dir <dir>]
 *
 * `reset-admin` pose un mot de passe temporaire aléatoire (à changer à la connexion), déverrouille
 * et réactive le compte administrateur, révoque ses sessions et l'audite. Pas de « mot de passe
 * oublié » par le réseau. Les autres commandes (`start`, `verify-backup`, `version`) sont
 * fournies par l'exécutable principal (WP7/WP10).
 */
import { hasExplicitEntry } from './runtime/entry-flag.js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openDatabase, type DbConnection } from './db/connection.js';
import { createReader, createWithTx } from './db/tx.js';
import { loadOrCreateKeystore } from './crypto/keystore.js';
import { PasswordHasher, type PasswordHasherOptions } from './crypto/password.js';
import { base32Encode } from './crypto/tokens.js';
import { createAuditService } from './modules/audit/service.js';
import { createFileSetupTokenStore } from './modules/setup/setup-token.js';
import { countUsers, findUserByUsername } from './modules/users/repo.js';
import { systemClock, type Clock } from './types.js';

export const DB_FILE = 'stock.db';

export interface CliIo {
  stdout: { write(s: string): unknown };
  stderr: { write(s: string): unknown };
  env: Readonly<Record<string, string | undefined>>;
  platform?: NodeJS.Platform;
  clock?: Clock;
  password?: PasswordHasherOptions;
}

/** Répertoire de données par défaut (§1), surchargeable par `--data-dir` ou `GS_DATA_DIR`. */
export function defaultDataDir(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): string {
  if (platform === 'win32') return join(env.ProgramData ?? 'C:\\ProgramData', 'GestionStock');
  if (platform === 'darwin') return '/Library/Application Support/GestionStock';
  return '/var/lib/gestion-stock';
}

interface ParsedArgs {
  command: string | undefined;
  positional: string[];
  dataDir: string | undefined;
}

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const positional: string[] = [];
  let dataDir: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--data-dir') dataDir = argv[++i];
    else if (arg.startsWith('--data-dir=')) dataDir = arg.slice('--data-dir='.length);
    else positional.push(arg);
  }
  return { command: positional.shift(), positional, dataDir };
}

const USAGE = `Usage :
  gestion-stock print-setup-token [--data-dir <dossier>]
  gestion-stock reset-admin <identifiant> [--data-dir <dossier>]
`;

/** Mot de passe temporaire : 100 bits, 4 groupes de 5 caractères base32. */
export function temporaryPassword(): string {
  return base32Encode(randomBytes(13)).slice(0, 20).match(/.{5}/g)!.join('-');
}

function openExisting(dataDir: string): DbConnection {
  const path = join(dataDir, DB_FILE);
  if (!existsSync(path)) throw new Error(`Base introuvable : ${path} (vérifiez --data-dir)`);
  return openDatabase({ path });
}

function printSetupToken(dataDir: string, io: CliIo): number {
  const db = openExisting(dataDir);
  try {
    if (countUsers(createReader(db)) > 0) {
      io.stderr.write('L’installation est déjà faite : aucun jeton d’installation.\n');
      return 1;
    }
  } finally {
    db.close();
  }
  const token = createFileSetupTokenStore(dataDir).ensure();
  io.stdout.write(`Jeton d’installation : ${token}\n`);
  return 0;
}

async function resetAdmin(
  dataDir: string,
  username: string | undefined,
  io: CliIo,
): Promise<number> {
  if (!username) {
    io.stderr.write(USAGE);
    return 2;
  }
  if (!existsSync(join(dataDir, 'keys', 'master.key'))) {
    io.stderr.write('Clé maîtresse introuvable : répertoire de données incorrect ?\n');
    return 1;
  }
  const clock = io.clock ?? systemClock;
  const db = openExisting(dataDir);
  try {
    const user = findUserByUsername(createReader(db), username);
    if (!user || user.role !== 'admin' || user.is_anonymized === 1) {
      io.stderr.write('Aucun compte administrateur avec cet identifiant.\n');
      return 1;
    }
    const password = temporaryPassword();
    const hash = await new PasswordHasher(io.password).hash(password);
    const { keystore } = loadOrCreateKeystore(dataDir);
    const audit = createAuditService({ keystore, clock });
    createWithTx(db)((tx) => {
      const now = clock.now().toISOString();
      tx.run(
        `UPDATE users SET password_hash = ?, must_change_password = 1, password_changed_at = ?,
           failed_logins = 0, locked_until = NULL, is_active = 1, updated_at = ? WHERE id = ?`,
        [hash, now, now, user.id],
      );
      const revoked = tx.run('DELETE FROM sessions WHERE user_id = ?', [user.id]).changes;
      audit.record(tx, null, {
        action: 'USER_PASSWORD_RESET',
        entityType: 'user',
        entityId: user.id,
        data: { via: 'cli', reactivated: user.is_active === 0, sessionsRevoked: revoked },
        ip: null,
      });
    });
    io.stdout.write(
      `Mot de passe temporaire de « ${user.username} » : ${password}\n` +
        'Il devra être changé à la prochaine connexion.\n',
    );
    return 0;
  } finally {
    db.close();
  }
}

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const args = parseArgs(argv);
  const dataDir =
    args.dataDir ?? io.env.GS_DATA_DIR ?? defaultDataDir(io.platform ?? process.platform, io.env);
  try {
    switch (args.command) {
      case 'print-setup-token':
        return printSetupToken(dataDir, io);
      case 'reset-admin':
        return await resetAdmin(dataDir, args.positional[0], io);
      default:
        io.stderr.write(USAGE);
        return 2;
    }
  } catch (err) {
    io.stderr.write(`Erreur : ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}

/* c8 ignore next 4 */
if (
  !hasExplicitEntry() &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void runCli(process.argv.slice(2), process).then((code) => {
    process.exitCode = code;
  });
}
