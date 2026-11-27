import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, type DbConnection } from '../../src/db/connection.js';
import { migrate } from '../../src/db/migrate.js';

export interface TestDb {
  db: DbConnection;
  dir: string;
  path: string;
  /** Ferme et supprime le répertoire temporaire. */
  cleanup(): void;
}

/** Base SQLite temporaire (fichier réel, WAL) ; migrée sauf `migrated: false`. */
export function createTestDb(options: { migrated?: boolean } = {}): TestDb {
  const dir = mkdtempSync(join(tmpdir(), 'gs-test-'));
  const path = join(dir, 'stock.db');
  const db = openDatabase({ path });
  if (options.migrated !== false) migrate(db);
  return {
    db,
    dir,
    path,
    cleanup() {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
