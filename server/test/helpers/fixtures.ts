/**
 * Données de test insérées en SQL direct (les lots WP3/WP4 n'ont pas à dépendre du code de WP2).
 * Toutes les fonctions prennent une `Tx` : à appeler dans `withTx`.
 */
import type { Tx } from '../../src/db/tx.js';

const TS = '2026-11-27T08:00:00.000Z';

export function insertUser(
  tx: Tx,
  user: { username?: string; role?: 'admin' | 'user'; displayName?: string } = {},
): number {
  const username = user.username ?? `user${Math.random().toString(36).slice(2, 10)}`;
  return tx.run(
    `INSERT INTO users (username, display_name, role, password_hash, password_changed_at, created_at, updated_at)
     VALUES (?, ?, ?, '$scrypt$test', ?, ?, ?)`,
    [username, user.displayName ?? username, user.role ?? 'user', TS, TS, TS],
  ).lastInsertRowid;
}

export function categoryId(tx: Tx, name = 'Médicament'): number {
  const row = tx.get<{ id: number }>('SELECT id FROM categories WHERE name = ?', [name]);
  if (!row) throw new Error(`Catégorie absente : ${name}`);
  return row.id;
}

export function insertProduct(
  tx: Tx,
  p: { name?: string; createdBy: number; categoryId?: number; lowThreshold?: number },
): number {
  const name = p.name ?? 'Paracétamol 500 mg';
  return tx.run(
    `INSERT INTO products (name, name_search, category_id, low_threshold, created_by, created_at, updated_at)
     VALUES (?, lower(?), ?, ?, ?, ?, ?)`,
    [name, name, p.categoryId ?? categoryId(tx), p.lowThreshold ?? 0, p.createdBy, TS, TS],
  ).lastInsertRowid;
}

export function insertLocation(tx: Tx, l: { name?: string; type?: string } = {}): number {
  return tx.run('INSERT INTO locations (name, type, created_at) VALUES (?, ?, ?)', [
    l.name ?? `Emplacement ${Math.random().toString(36).slice(2, 8)}`,
    l.type ?? 'reserve',
    TS,
  ]).lastInsertRowid;
}

export function insertLot(
  tx: Tx,
  l: { productId: number; lotNumber?: string; expiryDate?: string | null },
): number {
  return tx.run(
    `INSERT INTO lots (product_id, lot_number, expiry_date, first_received_at, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [l.productId, l.lotNumber ?? '', l.expiryDate ?? null, TS, TS],
  ).lastInsertRowid;
}

let opCounter = 0;
/** UUID v4 déterministe pour les tests. */
export function testOperationId(): string {
  opCounter++;
  return `00000000-0000-4000-8000-${opCounter.toString(16).padStart(12, '0')}`;
}

export interface MovementFixture {
  type: 'ENTREE' | 'SORTIE' | 'TRANSFERT' | 'REGULARISATION' | 'ANNULATION';
  lotId: number;
  userId: number;
  quantity: number;
  from?: number | null;
  to?: number | null;
  reason?: string | null;
  cancels?: number | null;
  operationId?: string;
  lineNo?: number;
}

export function insertMovement(tx: Tx, m: MovementFixture): number {
  return tx.run(
    `INSERT INTO movements (operation_id, line_no, type, lot_id, from_location_id, to_location_id, quantity,
       reason, cancels_movement_id, user_id, occurred_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      m.operationId ?? testOperationId(),
      m.lineNo ?? 1,
      m.type,
      m.lotId,
      m.from ?? null,
      m.to ?? null,
      m.quantity,
      m.reason ?? null,
      m.cancels ?? null,
      m.userId,
      TS,
      TS,
    ],
  ).lastInsertRowid;
}

export function stockOf(tx: Tx, lotId: number, locationId: number): number | undefined {
  return tx.get<{ quantity: number }>(
    'SELECT quantity FROM stock_lines WHERE lot_id = ? AND location_id = ?',
    [lotId, locationId],
  )?.quantity;
}
