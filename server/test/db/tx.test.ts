import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { createWithTx, type Tx, type WithTx } from '../../src/db/tx.js';
import { createTestDb, type TestDb } from '../helpers/test-db.js';

let t: TestDb;
let withTx: WithTx;
beforeEach(() => {
  t = createTestDb();
  withTx = createWithTx(t.db);
  t.db.exec('CREATE TABLE probe (v INTEGER)');
});
afterEach(() => t.cleanup());

const count = (): number =>
  (t.db.prepare('SELECT count(*) AS n FROM probe').get() as { n: number }).n;

describe('withTx', () => {
  it('valide et renvoie le résultat', () => {
    const r = withTx((tx) => tx.run('INSERT INTO probe VALUES (1)').changes);
    expect(r).toBe(1);
    expect(count()).toBe(1);
    expect(t.db.inTransaction).toBe(false);
  });

  it('annule tout sur exception', () => {
    expect(() =>
      withTx((tx) => {
        tx.run('INSERT INTO probe VALUES (1)');
        throw new Error('échec');
      }),
    ).toThrow('échec');
    expect(count()).toBe(0);
    expect(t.db.inTransaction).toBe(false);
  });

  it('refuse une fonction asynchrone et annule', () => {
    const asyncFn = async (tx: Tx): Promise<void> => {
      tx.run('INSERT INTO probe VALUES (1)');
      await Promise.resolve();
    };
    // @ts-expect-error — interdit par le type de withTx
    expect(() => withTx(asyncFn)).toThrow(/synchrone/);
    expect(count()).toBe(0);
  });

  it('refuse les transactions imbriquées', () => {
    expect(() => withTx(() => withTx(() => 1))).toThrow(/imbriquée/);
    expect(t.db.inTransaction).toBe(false);
  });

  it('la poignée est inutilisable après la transaction', () => {
    let leaked: Tx | undefined;
    withTx((tx) => {
      leaked = tx;
    });
    expect(() => leaked?.run('INSERT INTO probe VALUES (1)')).toThrow(/hors de sa transaction/);
  });

  it('prend le verrou d’écriture dès BEGIN (IMMEDIATE)', () => {
    const other = openDatabase({ path: t.path });
    try {
      other.exec('PRAGMA busy_timeout = 0');
      withTx(() => {
        expect(() => other.exec('BEGIN IMMEDIATE')).toThrow(/locked|busy/i);
      });
      other.exec('BEGIN IMMEDIATE');
      other.exec('ROLLBACK');
    } finally {
      other.close();
    }
  });

  it('accepte paramètres positionnels et nommés', () => {
    withTx((tx) => {
      tx.run('INSERT INTO probe VALUES (?)', [1]);
      tx.run('INSERT INTO probe VALUES (:v)', { v: 2 });
      expect(tx.all<{ v: number }>('SELECT v FROM probe ORDER BY v')).toEqual([{ v: 1 }, { v: 2 }]);
    });
  });
});
