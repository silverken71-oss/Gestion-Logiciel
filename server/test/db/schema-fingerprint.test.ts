import { afterEach, describe, expect, it } from 'vitest';
import { loadMigrations, makeMigration } from '../../src/db/migrate.js';
import {
  canonicalSchema,
  diffSchema,
  isSameSchema,
  readSchema,
  schemaFingerprint,
} from '../../src/db/schema-fingerprint.js';
import { createTestDb, type TestDb } from '../helpers/test-db.js';

let testDb: TestDb | null = null;
afterEach(() => {
  testDb?.cleanup();
  testDb = null;
});

describe('empreinte du schéma (RT-01)', () => {
  it('une base migrée sur disque a exactement le schéma canonique en mémoire', () => {
    testDb = createTestDb();
    const known = loadMigrations();
    const expected = canonicalSchema(known, known.length);
    const actual = readSchema(testDb.db);
    expect(isSameSchema(diffSchema(expected, actual))).toBe(true);
    expect(schemaFingerprint(actual)).toBe(schemaFingerprint(expected));
    expect(actual.some((o) => o.type === 'trigger' && o.name === 'audit_no_update')).toBe(true);
    expect(actual.some((o) => o.name.startsWith('sqlite_'))).toBe(false);
  });

  it('détecte objets ajoutés, retirés et modifiés', () => {
    testDb = createTestDb();
    const known = loadMigrations();
    testDb.db.exec('CREATE VIEW v AS SELECT 1');
    testDb.db.exec('DROP TRIGGER movements_no_delete');
    testDb.db.exec('DROP INDEX audit_ts');
    testDb.db.exec('CREATE INDEX audit_ts ON audit_log(action)');
    const diff = diffSchema(canonicalSchema(known, known.length), readSchema(testDb.db));
    expect(diff).toEqual({
      unexpected: ['view:v'],
      missing: ['trigger:movements_no_delete'],
      modified: ['index:audit_ts'],
    });
  });

  it('le schéma canonique dépend de la version', () => {
    const known = [
      ...loadMigrations(),
      makeMigration(loadMigrations().length + 1, 'test_ajout', 'CREATE TABLE t_test (x INTEGER);'),
    ];
    const previous = canonicalSchema(known, known.length - 1);
    const next = canonicalSchema(known, known.length);
    expect(schemaFingerprint(previous)).not.toBe(schemaFingerprint(next));
    expect(diffSchema(previous, next).unexpected).toEqual(['table:t_test']);
    expect(() => canonicalSchema(known, known.length + 1)).toThrow();
  });
});
