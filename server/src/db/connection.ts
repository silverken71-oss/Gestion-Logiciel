/**
 * Accès SQLite isolé derrière ce module (§0) : seul fichier qui importe `node:sqlite`.
 * Une bascule vers un autre pilote synchrone (ex. better-sqlite3) ne toucherait que lui.
 *
 * `node:sqlite` est synchrone : une seule connexion d'écriture par processus (§1).
 */
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type { StatementSync };

/** `application_id` = 'GST1' : identifie une base de ce logiciel (refus d'ouvrir autre chose). */
export const APPLICATION_ID = 0x47535431;

/** Valeurs liables dans une requête préparée. */
export type SqlValue = null | number | bigint | string | Uint8Array;
export type SqlParams = readonly SqlValue[] | Readonly<Record<string, SqlValue>>;

export interface OpenOptions {
  /** Chemin du fichier, ou `:memory:` (tests unitaires seulement : pas de WAL). */
  path: string;
  readOnly?: boolean;
}

/**
 * Connexion applicative : enveloppe minimale de `DatabaseSync` avec cache de requêtes préparées.
 * Les modules métier n'y accèdent qu'au travers de `withTx` (écriture) ou `read` (lecture).
 */
export class DbConnection {
  readonly path: string;
  #db: DatabaseSync;
  readonly #cache = new Map<string, StatementSync>();
  readonly #reopen: (() => DatabaseSync) | undefined;

  constructor(db: DatabaseSync, path: string, reopen?: () => DatabaseSync) {
    this.#db = db;
    this.path = path;
    this.#reopen = reopen;
  }

  /**
   * Remplace le fichier de base sous la connexion (restauration, §5.12) : ferme la base, exécute
   * `swap` (renommage des fichiers, SYNCHRONE), puis rouvre le même chemin avec les mêmes PRAGMA.
   * Si `swap` échoue, la base d'origine est rouverte avant de propager l'erreur.
   */
  replaceFile(swap: () => void): void {
    if (!this.#reopen) throw new Error('Connexion non rouvrable (base en mémoire)');
    if (this.inTransaction) throw new Error('Remplacement refusé : transaction ouverte');
    this.#cache.clear();
    if (this.#db.isOpen) this.#db.close();
    try {
      swap();
    } catch (err) {
      this.#db = this.#reopen();
      throw err;
    }
    this.#db = this.#reopen();
  }

  /** Requête préparée mise en cache (SQL statique uniquement : règle ESLint no-sql-concat). */
  prepare(sql: string): StatementSync {
    let stmt = this.#cache.get(sql);
    if (!stmt) {
      stmt = this.#db.prepare(sql);
      this.#cache.set(sql, stmt);
    }
    return stmt;
  }

  /** Exécute un script SQL de confiance (migrations, PRAGMA). Jamais de donnée utilisateur. */
  exec(sql: string): void {
    this.#db.exec(sql);
  }

  get isOpen(): boolean {
    return this.#db.isOpen;
  }

  /** Vrai si une transaction est ouverte sur la connexion. */
  get inTransaction(): boolean {
    return this.#db.isTransaction;
  }

  close(): void {
    this.#cache.clear();
    if (this.#db.isOpen) this.#db.close();
  }
}

/** Lecture d'un PRAGMA (noms en liste blanche, jamais de valeur externe). */
const PRAGMA_READS = {
  application_id: 'PRAGMA application_id',
  foreign_keys: 'PRAGMA foreign_keys',
} as const;

function pragmaValue(conn: DbConnection, name: keyof typeof PRAGMA_READS): unknown {
  const row = conn.prepare(PRAGMA_READS[name]).get() as Record<string, unknown> | undefined;
  return row ? Object.values(row)[0] : undefined;
}

/**
 * Ouvre la base et applique les PRAGMA obligatoires (§3) :
 * foreign_keys=ON, journal_mode=WAL, synchronous=FULL, busy_timeout=5000, trusted_schema=OFF,
 * application_id=GST1. Refuse une base appartenant à une autre application.
 */
export function openDatabase(options: OpenOptions): DbConnection {
  const { path, readOnly = false } = options;
  if (path !== ':memory:' && !readOnly) mkdirSync(dirname(path), { recursive: true });

  const openRaw = (): DatabaseSync =>
    new DatabaseSync(path, {
      readOnly,
      enableForeignKeyConstraints: true,
      // Interdit les littéraux entre guillemets doubles pris pour des chaînes (piège SQLite).
      enableDoubleQuotedStringLiterals: false,
    });
  const conn = new DbConnection(
    openRaw(),
    path,
    path === ':memory:' ? undefined : () => openAndCheck(openRaw, path, readOnly),
  );
  try {
    configure(conn, path, readOnly);
  } catch (err) {
    conn.close();
    throw err;
  }
  return conn;
}

/** Réouverture après remplacement du fichier : mêmes PRAGMA et mêmes contrôles qu'à l'ouverture. */
function openAndCheck(openRaw: () => DatabaseSync, path: string, readOnly: boolean): DatabaseSync {
  const raw = openRaw();
  const probe = new DbConnection(raw, path);
  try {
    configure(probe, path, readOnly);
  } catch (err) {
    probe.close();
    throw err;
  }
  return raw;
}

function configure(conn: DbConnection, path: string, readOnly: boolean): void {
  conn.exec('PRAGMA busy_timeout = 5000');
  conn.exec('PRAGMA foreign_keys = ON');
  conn.exec('PRAGMA trusted_schema = OFF');
  if (!readOnly) {
    if (path !== ':memory:') conn.exec('PRAGMA journal_mode = WAL');
    conn.exec('PRAGMA synchronous = FULL');
  }

  const appId = Number(pragmaValue(conn, 'application_id'));
  if (appId === 0 && !readOnly) {
    const objects = conn.prepare('SELECT count(*) AS n FROM sqlite_schema').get() as {
      n: number;
    };
    if (objects.n > 0) throw new Error('Base SQLite inconnue : application_id absent');
    conn.exec('PRAGMA application_id = 1196643377'); // = APPLICATION_ID (0x47535431)
  } else if (appId !== APPLICATION_ID && !(appId === 0 && readOnly)) {
    throw new Error('Ce fichier n’est pas une base Gestion Stock (application_id)');
  }
  if (Number(pragmaValue(conn, 'foreign_keys')) !== 1) {
    throw new Error('PRAGMA foreign_keys non activé');
  }
}
