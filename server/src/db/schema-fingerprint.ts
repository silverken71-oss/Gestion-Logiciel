/**
 * Empreinte du schéma SQLite (RT-01) : liste normalisée des objets de `sqlite_schema` (tables,
 * index, vues, triggers) hors objets internes `sqlite_%`. Le schéma CANONIQUE d'une version est
 * obtenu en appliquant les migrations connues 1..version sur une base vierge en mémoire : toute base
 * restaurée doit lui être strictement identique (aucun objet inconnu, manquant ou modifié).
 */
import { createHash } from 'node:crypto';
import { openDatabase, type DbConnection } from './connection.js';
import { migrate, type Migration } from './migrate.js';

export interface SchemaObject {
  type: string;
  name: string;
  tblName: string;
  /** DDL normalisée (`null` pour les index implicites de contraintes). */
  sql: string | null;
}

export interface SchemaDiff {
  /** Objets présents dans la base mais absents du schéma attendu. */
  unexpected: string[];
  /** Objets attendus absents de la base. */
  missing: string[];
  /** Objets de même nom dont la définition diffère. */
  modified: string[];
}

/** Normalisation minimale : fins de ligne et espaces de bord (la DDL est sinon comparée telle quelle). */
export function normalizeDdl(sql: string | null): string | null {
  return sql === null ? null : sql.replace(/\r\n?/g, '\n').trim();
}

/** Objets du schéma, triés (type, nom). */
export function readSchema(conn: DbConnection): SchemaObject[] {
  const rows = conn
    .prepare(
      `SELECT type, name, tbl_name AS tblName, sql FROM sqlite_schema
        WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
        ORDER BY type, name`,
    )
    .all() as unknown as { type: string; name: string; tblName: string; sql: string | null }[];
  return rows.map((r) => ({
    type: r.type,
    name: r.name,
    tblName: r.tblName,
    sql: normalizeDdl(r.sql),
  }));
}

export function schemaFingerprint(objects: readonly SchemaObject[]): string {
  const canonical = objects.map((o) => [o.type, o.name, o.tblName, o.sql]);
  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex');
}

const cache = new Map<string, SchemaObject[]>();

/** Schéma attendu après application des migrations 1..`version` (mémoïsé par contenu). */
export function canonicalSchema(migrations: readonly Migration[], version: number): SchemaObject[] {
  const subset = migrations.slice(0, version);
  if (subset.length !== version) throw new Error(`Migrations insuffisantes pour v${version}`);
  const key = subset.map((m) => m.sha256).join(':');
  const hit = cache.get(key);
  if (hit) return hit;
  const conn = openDatabase({ path: ':memory:' });
  try {
    migrate(conn, subset, { now: () => new Date(0) });
    const schema = readSchema(conn);
    cache.set(key, schema);
    return schema;
  } finally {
    conn.close();
  }
}

const label = (o: SchemaObject): string => `${o.type}:${o.name}`;

export function diffSchema(
  expected: readonly SchemaObject[],
  actual: readonly SchemaObject[],
): SchemaDiff {
  const exp = new Map(expected.map((o) => [label(o), o]));
  const act = new Map(actual.map((o) => [label(o), o]));
  const unexpected = [...act.keys()].filter((k) => !exp.has(k));
  const missing = [...exp.keys()].filter((k) => !act.has(k));
  const modified = [...act.entries()]
    .filter(([k, o]) => {
      const e = exp.get(k);
      return e !== undefined && (e.sql !== o.sql || e.tblName !== o.tblName);
    })
    .map(([k]) => k);
  return { unexpected, missing, modified };
}

export function isSameSchema(diff: SchemaDiff): boolean {
  return diff.unexpected.length === 0 && diff.missing.length === 0 && diff.modified.length === 0;
}
