import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OfflineSnapshot } from '@gestion-stock/shared/schemas/offline';
import { createTestApp, type TestApp } from '../helpers/test-app.js';
import {
  insertLocation,
  insertLot,
  insertMovement,
  insertProduct,
  insertUser,
} from '../helpers/fixtures.js';

const URL = '/api/v1/offline/snapshot';

describe('GET /offline/snapshot', () => {
  let t: TestApp;
  let userId: number;

  beforeEach(async () => {
    t = await createTestApp();
    userId = t.deps.withTx((tx) => {
      const user = insertUser(tx, { role: 'user' });
      const reserve = insertLocation(tx, { name: 'Réserve' });
      const p = insertProduct(tx, { createdBy: user, name: 'Sérum', lowThreshold: 2 });
      tx.run('UPDATE products SET notes = ?, supplier = ? WHERE id = ?', [
        'note secrète',
        'Fournisseur X',
        p,
      ]);
      tx.run(
        "INSERT INTO barcodes (product_id, type, value, normalized, created_at) VALUES (?, 'INTERNAL', 'ABC', 'INT:ABC', '2026-01-01T00:00:00.000Z')",
        [p],
      );
      const lot = insertLot(tx, { productId: p, lotNumber: 'L1', expiryDate: '2027-01-31' });
      insertMovement(tx, { type: 'ENTREE', lotId: lot, userId: user, quantity: 5, to: reserve });
      const archived = insertProduct(tx, { createdBy: user, name: 'Archivé' });
      tx.run('UPDATE products SET is_archived = 1 WHERE id = ?', [archived]);
      return user;
    });
  });
  afterEach(async () => {
    await t.close();
  });

  it('refuse un anonyme', async () => {
    t.asUser(null);
    const res = await t.app.inject({ method: 'GET', url: URL });
    expect(res.statusCode).toBe(401);
  });

  it('délivre un contenu minimal conforme au schéma partagé, sans notes ni fournisseur', async () => {
    t.asUser({ userId, role: 'user' });
    const res = await t.app.inject({ method: 'GET', url: URL });
    expect(res.statusCode).toBe(200);
    const snap = OfflineSnapshot.parse(res.json());
    expect(snap.products.map((p) => p.name)).toEqual(['Sérum']);
    expect(snap.barcodes).toEqual([{ productId: snap.products[0]?.id, normalized: 'INT:ABC' }]);
    expect(snap.lots).toHaveLength(1);
    expect(snap.stockLines[0]?.quantity).toBe(5);
    expect(snap.expiryTiers).toEqual([90, 30, 7]);
    expect(snap.instanceId).toMatch(/^[0-9a-f]{32}$/);
    const raw = res.body;
    for (const forbidden of ['note secrète', 'Fournisseur X', 'password', 'audit', 'username']) {
      expect(raw).not.toContain(forbidden);
    }
  });

  it('répond 304 si le contenu est inchangé (ETag)', async () => {
    t.asUser({ userId, role: 'user' });
    const first = await t.app.inject({ method: 'GET', url: URL });
    const etag = first.headers.etag as string;
    expect(etag).toBeTruthy();
    const second = await t.app.inject({
      method: 'GET',
      url: URL,
      headers: { 'if-none-match': etag },
    });
    expect(second.statusCode).toBe(304);
    expect(second.body).toBe('');
  });

  it('est refusée quand la consultation hors ligne est désactivée', async () => {
    t.deps.withTx((tx) =>
      tx.run("UPDATE settings SET value_json = 'false' WHERE key = 'offlineEnabled'"),
    );
    t.asUser({ userId, role: 'user' });
    const res = await t.app.inject({ method: 'GET', url: URL });
    expect(res.statusCode).toBe(403);
  });
});
