/**
 * Migrations SQL versionnées (§3) : fichiers `NNNN_nom.sql` immuables, appliqués dans l'ordre,
 * chacun dans sa propre transaction, consignés dans `schema_migrations` avec leur SHA-256.
 * - somme de contrôle différente d'une migration déjà appliquée → refus de démarrer ;
 * - base plus récente que l'application (version inconnue) → refus de démarrer ;
 * - pas de migration descendante : on restaure une sauvegarde.
 * Le hook `beforeApply` permet la sauvegarde automatique préalable (ENF-34, WP7).
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { listAssets, readAssetText } from '../runtime/assets.js';
import type { DbConnection } from './connection.js';

export interface Migration {
  version: number;
  name: string;
  sql: string;
  sha256: string;
}

export interface AppliedMigration {
  version: number;
  name: string;
}

export const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url));
const FILE_RE = /^(\d{4})_([a-z0-9_]+)\.sql$/;

/** Construit une migration ; les fins de ligne sont normalisées (somme identique sous Windows). */
export function makeMigration(version: number, name: string, sql: string): Migration {
  const normalized = sql.replace(/\r\n/g, '\n');
  return {
    version,
    name,
    sql: normalized,
    sha256: createHash('sha256').update(normalized, 'utf8').digest('hex'),
  };
}

/** Charge et valide les migrations d'un répertoire (numérotation contiguë depuis 0001). */
export function loadMigrations(dir?: string): Migration[] {
  // Sans dossier explicite : fichiers embarqués (disque en développement, assets en SEA).
  const files = (
    dir === undefined
      ? listAssets('migrations/').map((n) => n.slice('migrations/'.length))
      : readdirSync(dir)
  )
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const migrations = files.map((file) => {
    const m = FILE_RE.exec(file);
    if (!m) throw new Error(`Nom de migration invalide : ${file}`);
    const sql =
      dir === undefined
        ? readAssetText(`migrations/${file}`)
        : readFileSync(join(dir, file), 'utf8');
    return makeMigration(Number(m[1]), m[2] as string, sql);
  });
  migrations.forEach((m, i) => {
    if (m.version !== i + 1)
      throw new Error(`Migrations non contiguës : ${m.version} en position ${i + 1}`);
  });
  return migrations;
}

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationError';
  }
}

export interface MigrateOptions {
  /** Appelé une fois, avant la première migration à appliquer (sauvegarde préalable). */
  beforeApply?: (pending: readonly Migration[]) => void;
  now?: () => Date;
}

/** Version de schéma courante (0 si base vierge). */
export function currentSchemaVersion(conn: DbConnection): number {
  const exists = conn
    .prepare(
      "SELECT 1 AS ok FROM sqlite_schema WHERE type = 'table' AND name = 'schema_migrations'",
    )
    .get();
  if (!exists) return 0;
  const row = conn.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as {
    v: number | null;
  };
  return row.v ?? 0;
}

/** Applique les migrations manquantes ; renvoie celles qui l'ont été. */
export function migrate(
  conn: DbConnection,
  migrations: readonly Migration[] = loadMigrations(),
  options: MigrateOptions = {},
): AppliedMigration[] {
  const now = options.now ?? (() => new Date());
  conn.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    sha256     TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);

  const applied = conn
    .prepare('SELECT version, name, sha256 FROM schema_migrations ORDER BY version')
    .all() as { version: number; name: string; sha256: string }[];
  const known = new Map(migrations.map((m) => [m.version, m]));
  for (const row of applied) {
    const m = known.get(row.version);
    if (!m) {
      throw new MigrationError(
        `Base créée par une version plus récente (migration ${row.version} inconnue) : mettez à jour le logiciel`,
      );
    }
    if (m.sha256 !== row.sha256) {
      throw new MigrationError(
        `Migration ${row.version} modifiée après application (somme de contrôle)`,
      );
    }
  }

  const done = new Set(applied.map((r) => r.version));
  const pending = migrations.filter((m) => !done.has(m.version));
  if (pending.length === 0) return [];
  options.beforeApply?.(pending);

  const result: AppliedMigration[] = [];
  for (const m of pending) {
    conn.exec('BEGIN IMMEDIATE');
    try {
      conn.exec(m.sql);
      conn
        .prepare(
          'INSERT INTO schema_migrations (version, name, sha256, applied_at) VALUES (?, ?, ?, ?)',
        )
        .run(m.version, m.name, m.sha256, now().toISOString());
      conn.exec('COMMIT');
    } catch (err) {
      if (conn.inTransaction) conn.exec('ROLLBACK');
      throw new MigrationError(
        `Échec de la migration ${m.version}_${m.name} : ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    result.push({ version: m.version, name: m.name });
  }
  return result;
}
