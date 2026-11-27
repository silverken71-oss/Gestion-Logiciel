/**
 * Triggers du §3 : invariants du stock garantis par la base elle-même, quel que soit le code
 * applicatif (quantité jamais négative, seule voie d'écriture = mouvement, journal immuable).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWithTx, type Tx, type WithTx } from '../../src/db/tx.js';
import { checkIntegrity } from '../../src/db/integrity.js';
import { AppError } from '../../src/errors.js';
import {
  insertLocation,
  insertLot,
  insertMovement,
  insertProduct,
  insertUser,
  stockOf,
} from '../helpers/fixtures.js';
import { createTestDb, type TestDb } from '../helpers/test-db.js';

let t: TestDb;
let withTx: WithTx;
let ids: { user: number; product: number; lot: number; a: number; b: number };

beforeEach(() => {
  t = createTestDb();
  withTx = createWithTx(t.db);
  ids = withTx((tx) => {
    const user = insertUser(tx, { role: 'admin' });
    const product = insertProduct(tx, { createdBy: user });
    const lot = insertLot(tx, { productId: product, lotNumber: 'AB12', expiryDate: '2026-06-30' });
    return {
      user,
      product,
      lot,
      a: insertLocation(tx, { name: 'Réserve', type: 'reserve' }),
      b: insertLocation(tx, { name: 'Salle de soin', type: 'salle_soin' }),
    };
  });
});
afterEach(() => t.cleanup());

const entry = (tx: Tx, qty: number, to = ids.a): number =>
  insertMovement(tx, { type: 'ENTREE', lotId: ids.lot, userId: ids.user, quantity: qty, to });

/** Code d'erreur métier levé par withTx (AppError) ou message SQLite brut. */
function failure(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof AppError) return err.code;
    return err instanceof Error ? err.message : String(err);
  }
  throw new Error('une erreur était attendue');
}

describe('application des mouvements', () => {
  it('une entrée crée la ligne de stock et marque had_stock', () => {
    withTx((tx) => entry(tx, 10));
    expect(withTx((tx) => stockOf(tx, ids.lot, ids.a))).toBe(10);
    const p = withTx((tx) =>
      tx.get<{ had_stock: number }>('SELECT had_stock FROM products WHERE id = ?', [ids.product]),
    );
    expect(p?.had_stock).toBe(1);
  });

  it('un transfert est atomique (source − q, destination + q)', () => {
    withTx((tx) => entry(tx, 10));
    withTx((tx) =>
      insertMovement(tx, {
        type: 'TRANSFERT',
        lotId: ids.lot,
        userId: ids.user,
        quantity: 4,
        from: ids.a,
        to: ids.b,
      }),
    );
    withTx((tx) => {
      expect(stockOf(tx, ids.lot, ids.a)).toBe(6);
      expect(stockOf(tx, ids.lot, ids.b)).toBe(4);
    });
  });

  it('la quantité ne devient jamais négative (STOCK_INSUFFICIENT, aucun mouvement créé)', () => {
    withTx((tx) => entry(tx, 3));
    const code = failure(() =>
      withTx((tx) =>
        insertMovement(tx, {
          type: 'SORTIE',
          lotId: ids.lot,
          userId: ids.user,
          quantity: 4,
          from: ids.a,
          reason: 'SOIN',
        }),
      ),
    );
    expect(code).toBe('STOCK_INSUFFICIENT');
    withTx((tx) => {
      expect(stockOf(tx, ids.lot, ids.a)).toBe(3);
      expect(tx.get<{ n: number }>('SELECT count(*) AS n FROM movements')?.n).toBe(1);
    });
  });

  it('une sortie depuis un emplacement sans stock est refusée', () => {
    const code = failure(() =>
      withTx((tx) =>
        insertMovement(tx, {
          type: 'SORTIE',
          lotId: ids.lot,
          userId: ids.user,
          quantity: 1,
          from: ids.b,
          reason: 'SOIN',
        }),
      ),
    );
    expect(code).toBe('STOCK_INSUFFICIENT');
  });

  it('le CHECK quantity >= 0 tient même si le garde-fou applicatif est contourné', () => {
    withTx((tx) => entry(tx, 1));
    const msg = failure(() =>
      withTx((tx) => {
        tx.run('UPDATE _apply_ctx SET active = 1 WHERE id = 1');
        tx.run('UPDATE stock_lines SET quantity = -1');
      }),
    );
    expect(msg).toMatch(/CHECK constraint failed/);
  });

  it('les contraintes de forme des mouvements sont imposées', () => {
    withTx((tx) => entry(tx, 10));
    // Sortie sans motif
    expect(
      failure(() =>
        withTx((tx) =>
          insertMovement(tx, {
            type: 'SORTIE',
            lotId: ids.lot,
            userId: ids.user,
            quantity: 1,
            from: ids.a,
          }),
        ),
      ),
    ).toMatch(/CHECK/);
    // Transfert vers le même emplacement
    expect(
      failure(() =>
        withTx((tx) =>
          insertMovement(tx, {
            type: 'TRANSFERT',
            lotId: ids.lot,
            userId: ids.user,
            quantity: 1,
            from: ids.a,
            to: ids.a,
          }),
        ),
      ),
    ).toMatch(/CHECK/);
    // Quantité nulle
    expect(failure(() => withTx((tx) => entry(tx, 0)))).toMatch(/CHECK/);
    // Même operation_id + line_no rejoué
    withTx((tx) =>
      insertMovement(tx, {
        type: 'ENTREE',
        lotId: ids.lot,
        userId: ids.user,
        quantity: 1,
        to: ids.a,
        operationId: '11111111-1111-4111-8111-111111111111',
      }),
    );
    expect(
      failure(() =>
        withTx((tx) =>
          insertMovement(tx, {
            type: 'ENTREE',
            lotId: ids.lot,
            userId: ids.user,
            quantity: 1,
            to: ids.a,
            operationId: '11111111-1111-4111-8111-111111111111',
          }),
        ),
      ),
    ).toBe('CONFLICT');
  });
});

describe('écriture directe de stock_lines interdite', () => {
  beforeEach(() => withTx((tx) => entry(tx, 5)));

  it('UPDATE direct refusé', () => {
    expect(failure(() => withTx((tx) => tx.run('UPDATE stock_lines SET quantity = 100')))).toBe(
      'STOCK_DIRECT_WRITE',
    );
  });

  it('INSERT direct avec quantité non nulle refusé', () => {
    expect(
      failure(() =>
        withTx((tx) =>
          tx.run(
            "INSERT INTO stock_lines (lot_id, location_id, quantity, updated_at) VALUES (?, ?, 7, 'x')",
            [ids.lot, ids.b],
          ),
        ),
      ),
    ).toBe('STOCK_DIRECT_WRITE');
  });

  it('DELETE refusé', () => {
    expect(failure(() => withTx((tx) => tx.run('DELETE FROM stock_lines')))).toBe('IMMUTABLE');
  });

  it('le drapeau _apply_ctx est revenu à 0 après chaque mouvement', () => {
    expect(
      withTx((tx) => tx.get<{ active: number }>('SELECT active FROM _apply_ctx')?.active),
    ).toBe(0);
  });
});

describe('mouvements immuables', () => {
  it('UPDATE et DELETE refusés', () => {
    const id = withTx((tx) => entry(tx, 5));
    expect(
      failure(() =>
        withTx((tx) => tx.run('UPDATE movements SET quantity = 50 WHERE id = ?', [id])),
      ),
    ).toBe('IMMUTABLE');
    expect(failure(() => withTx((tx) => tx.run('DELETE FROM movements WHERE id = ?', [id])))).toBe(
      'IMMUTABLE',
    );
    expect(withTx((tx) => stockOf(tx, ids.lot, ids.a))).toBe(5);
  });

  it('annulation : inverse exact accepté une seule fois', () => {
    const id = withTx((tx) => entry(tx, 5));
    withTx((tx) =>
      insertMovement(tx, {
        type: 'ANNULATION',
        lotId: ids.lot,
        userId: ids.user,
        quantity: 5,
        from: ids.a,
        cancels: id,
      }),
    );
    expect(withTx((tx) => stockOf(tx, ids.lot, ids.a))).toBe(0);
    // Deuxième annulation du même mouvement (unicité de cancels_movement_id)
    withTx((tx) => entry(tx, 5));
    expect(
      failure(() =>
        withTx((tx) =>
          insertMovement(tx, {
            type: 'ANNULATION',
            lotId: ids.lot,
            userId: ids.user,
            quantity: 5,
            from: ids.a,
            cancels: id,
          }),
        ),
      ),
    ).toBe('CONFLICT');
  });

  it('annulation non inverse refusée (INVALID_CANCELLATION)', () => {
    const id = withTx((tx) => entry(tx, 5));
    expect(
      failure(() =>
        withTx((tx) =>
          insertMovement(tx, {
            type: 'ANNULATION',
            lotId: ids.lot,
            userId: ids.user,
            quantity: 3,
            from: ids.a,
            cancels: id,
          }),
        ),
      ),
    ).toBe('INVALID_CANCELLATION');
  });

  it('un lot ne change jamais de produit et ne disparaît pas', () => {
    const other = withTx((tx) => insertProduct(tx, { createdBy: ids.user, name: 'Autre' }));
    expect(
      failure(() =>
        withTx((tx) => tx.run('UPDATE lots SET product_id = ? WHERE id = ?', [other, ids.lot])),
      ),
    ).toBe('IMMUTABLE');
    expect(failure(() => withTx((tx) => tx.run('DELETE FROM lots WHERE id = ?', [ids.lot])))).toBe(
      'IMMUTABLE',
    );
  });
});

describe('inventaires', () => {
  it('lignes figées une fois la session clôturée', () => {
    withTx((tx) => entry(tx, 5));
    const session = withTx(
      (tx) =>
        tx.run(
          "INSERT INTO inventory_sessions (location_id, status, started_by, started_at) VALUES (?, 'EN_COURS', ?, 'x')",
          [ids.a, ids.user],
        ).lastInsertRowid,
    );
    withTx((tx) =>
      tx.run('INSERT INTO inventory_lines VALUES (?, ?, ?, 4, ?, ?)', [
        session,
        ids.lot,
        ids.a,
        ids.user,
        'x',
      ]),
    );
    withTx((tx) =>
      tx.run(
        "UPDATE inventory_sessions SET status = 'VALIDEE', closed_at = 'y', closed_by = ? WHERE id = ?",
        [ids.user, session],
      ),
    );
    expect(
      failure(() => withTx((tx) => tx.run('UPDATE inventory_lines SET counted_qty = 9'))),
    ).toBe('INVENTORY_CLOSED');
    expect(failure(() => withTx((tx) => tx.run('DELETE FROM inventory_lines')))).toBe(
      'INVENTORY_CLOSED',
    );
    expect(
      failure(() =>
        withTx((tx) =>
          tx.run('INSERT INTO inventory_lines VALUES (?, ?, ?, 1, ?, ?)', [
            session,
            ids.lot,
            ids.b,
            ids.user,
            'x',
          ]),
        ),
      ),
    ).toBe('INVENTORY_CLOSED');
    expect(
      failure(() =>
        withTx((tx) =>
          tx.run(
            "UPDATE inventory_sessions SET status = 'EN_COURS', closed_at = NULL, closed_by = NULL",
          ),
        ),
      ),
    ).toBe('INVENTORY_CLOSED');
  });

  it('une seule session ouverte par emplacement', () => {
    const open = (tx: Tx): number =>
      tx.run(
        "INSERT INTO inventory_sessions (location_id, status, started_by, started_at) VALUES (?, 'EN_COURS', ?, 'x')",
        [ids.a, ids.user],
      ).lastInsertRowid;
    withTx(open);
    expect(failure(() => withTx(open))).toBe('CONFLICT');
  });
});

describe('contrôle d’intégrité', () => {
  it('rapproche stock_lines et mouvements', () => {
    withTx((tx) => entry(tx, 5));
    expect(checkIntegrity(t.db).ok).toBe(true);
    // Altération hors application (contournement volontaire du garde-fou).
    t.db.exec(
      'UPDATE _apply_ctx SET active = 1; UPDATE stock_lines SET quantity = 9; UPDATE _apply_ctx SET active = 0;',
    );
    const report = checkIntegrity(t.db);
    expect(report.ok).toBe(false);
    expect(report.stockMismatches).toEqual([
      { lotId: ids.lot, locationId: ids.a, stored: 9, expected: 5 },
    ]);
  });
});
