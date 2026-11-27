import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SETTING_KEYS,
  SETTINGS_DEFAULTS,
  SETTINGS_DEFINITIONS,
} from '@gestion-stock/shared/schemas/settings';
import { APPLICATION_ID, openDatabase } from '../../src/db/connection.js';
import {
  currentSchemaVersion,
  loadMigrations,
  makeMigration,
  migrate,
  MigrationError,
} from '../../src/db/migrate.js';
import { createTestDb, type TestDb } from '../helpers/test-db.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});
function tdb(migrated = true): TestDb {
  const t = createTestDb({ migrated });
  cleanups.push(() => t.cleanup());
  return t;
}
const pragma = (t: TestDb, name: string): unknown =>
  // eslint-disable-next-line local/no-sql-concat -- noms de PRAGMA constants du test
  Object.values(t.db.prepare(`PRAGMA ${name}`).get() as object)[0];

describe('connexion', () => {
  it('applique les PRAGMA obligatoires', () => {
    const t = tdb(false);
    expect(pragma(t, 'foreign_keys')).toBe(1);
    expect(pragma(t, 'journal_mode')).toBe('wal');
    expect(pragma(t, 'synchronous')).toBe(2); // FULL
    expect(pragma(t, 'busy_timeout')).toBe(5000);
    expect(pragma(t, 'trusted_schema')).toBe(0);
    expect(pragma(t, 'application_id')).toBe(APPLICATION_ID);
  });

  it('refuse une base SQLite appartenant à une autre application', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gs-foreign-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'autre.db');
    const raw = new DatabaseSync(path);
    raw.exec('CREATE TABLE x (a); PRAGMA application_id = 42;');
    raw.close();
    expect(() => openDatabase({ path })).toThrow(/application_id/);
  });
});

describe('migrations', () => {
  it('charge 0001 et 0002 contiguës', () => {
    const list = loadMigrations();
    expect(list.map((m) => `${m.version}_${m.name}`)).toEqual(['1_init', '2_seed']);
    expect(list.every((m) => /^[0-9a-f]{64}$/.test(m.sha256))).toBe(true);
  });

  it('applique le schéma complet puis est idempotent', () => {
    const t = tdb(false);
    const applied = migrate(t.db);
    expect(applied.map((a) => a.version)).toEqual([1, 2]);
    expect(currentSchemaVersion(t.db)).toBe(2);
    expect(migrate(t.db)).toEqual([]);

    const tables = (
      t.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all() as {
        name: string;
      }[]
    ).map((r) => r.name);
    for (const name of [
      'users',
      'sessions',
      'settings',
      'secrets',
      'categories',
      'products',
      'barcodes',
      'locations',
      'lots',
      '_apply_ctx',
      'stock_lines',
      'inventory_sessions',
      'inventory_lines',
      'movements',
      'kit_items',
      'kit_checks',
      'kit_check_lines',
      'alerts',
      'job_runs',
      'email_outbox',
      'audit_log',
      '_audit_purge',
      'schema_migrations',
    ]) {
      expect(tables).toContain(name);
    }
    expect(t.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('appelle beforeApply une seule fois, avec les migrations en attente', () => {
    const t = tdb(false);
    const calls: number[][] = [];
    migrate(t.db, loadMigrations(), { beforeApply: (p) => calls.push(p.map((m) => m.version)) });
    migrate(t.db, loadMigrations(), { beforeApply: (p) => calls.push(p.map((m) => m.version)) });
    expect(calls).toEqual([[1, 2]]);
  });

  it('refuse de démarrer si une migration appliquée a été modifiée', () => {
    const t = tdb();
    const altered = loadMigrations().map((m) =>
      m.version === 2 ? makeMigration(2, m.name, `${m.sql}\n-- modifié`) : m,
    );
    expect(() => migrate(t.db, altered)).toThrow(MigrationError);
  });

  it('refuse une base créée par une version plus récente', () => {
    const t = tdb();
    const older = loadMigrations().filter((m) => m.version === 1);
    expect(() => migrate(t.db, older)).toThrow(/plus récente/);
  });

  it('annule entièrement une migration en échec', () => {
    const t = tdb();
    const broken = [
      ...loadMigrations(),
      makeMigration(3, 'casse', 'CREATE TABLE ok (a); SELECT * FROM absente;'),
    ];
    expect(() => migrate(t.db, broken)).toThrow(MigrationError);
    expect(currentSchemaVersion(t.db)).toBe(2);
    expect(t.db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'ok'").get()).toBeUndefined();
  });

  it('normalise les fins de ligne (même somme sous Windows)', () => {
    expect(makeMigration(1, 'a', 'SELECT 1;\r\nSELECT 2;').sha256).toBe(
      makeMigration(1, 'a', 'SELECT 1;\nSELECT 2;').sha256,
    );
  });

  it('refuse des fichiers non contigus ou mal nommés', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gs-mig-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, '0001_a.sql'), 'SELECT 1;');
    writeFileSync(join(dir, '0003_c.sql'), 'SELECT 1;');
    expect(() => loadMigrations(dir)).toThrow(/contiguës/);
    writeFileSync(join(dir, '2_b.sql'), 'SELECT 1;');
    expect(() => loadMigrations(dir)).toThrow(/invalide/);
  });
});

describe('seed 0002', () => {
  it('crée les 6 catégories avec leurs drapeaux', () => {
    const t = tdb();
    const rows = t.db
      .prepare(
        'SELECT name, default_tracks_lot AS lot, default_expiry_required AS exp FROM categories ORDER BY id',
      )
      .all();
    expect(rows).toEqual([
      { name: 'Médicament', lot: 1, exp: 1 },
      { name: 'Consommable médical', lot: 0, exp: 1 },
      { name: 'Hygiène', lot: 0, exp: 0 },
      { name: 'Ménager', lot: 0, exp: 0 },
      { name: 'Vaccin', lot: 1, exp: 1 },
      { name: 'Autre', lot: 0, exp: 0 },
    ]);
    expect(t.db.prepare('SELECT id, active FROM _apply_ctx').all()).toEqual([{ id: 1, active: 0 }]);
    expect(t.db.prepare('SELECT count(*) AS n FROM locations').get()).toEqual({ n: 0 });
  });

  it('pose des réglages valides, identiques aux défauts partagés', () => {
    const t = tdb();
    const rows = t.db.prepare('SELECT key, value_json FROM settings').all() as {
      key: string;
      value_json: string;
    }[];
    const values = Object.fromEntries(
      rows.map((r) => [r.key, JSON.parse(r.value_json) as unknown]),
    );
    expect(Object.keys(values).sort()).toEqual([...SETTING_KEYS].sort());
    for (const key of SETTING_KEYS) {
      expect(SETTINGS_DEFINITIONS[key].safeParse(values[key]).success, key).toBe(true);
    }
    for (const [key, value] of Object.entries(SETTINGS_DEFAULTS))
      expect(values[key]).toEqual(value);
    expect(values['system.instanceId']).toMatch(/^[0-9a-f]{32}$/);
  });
});
