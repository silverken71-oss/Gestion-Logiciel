/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return --
   réponses JSON de l’API lues dynamiquement dans les assertions (schémas validés côté serveur). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { routes, type AnyRouteDef } from '@gestion-stock/shared';
import { createTestApp, type TestApp } from '../helpers/test-app.js';
import {
  categoryId,
  insertLocation,
  insertLot,
  insertMovement,
  insertProduct,
  insertUser,
} from '../helpers/fixtures.js';

let t: TestApp;
let adminId: number;
let userId: number;

beforeEach(async () => {
  t = await createTestApp();
  t.deps.withTx((tx) => {
    adminId = insertUser(tx, { username: 'admin1', role: 'admin' });
    userId = insertUser(tx, { username: 'user1', role: 'user' });
  });
  t.asUser({ userId, role: 'user' });
});
afterEach(async () => {
  await t.close();
});

const admin = (): void => t.asUser({ userId: adminId, role: 'admin' });

async function call(
  def: AnyRouteDef,
  url: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  const res = await t.app.inject({
    method: def.method,
    url,
    ...(body === undefined ? {} : { payload: body as object }),
  });
  return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : undefined };
}

const medId = (): number =>
  t.deps.read.get<{ id: number }>("SELECT id FROM categories WHERE name = 'Médicament'")!.id;

async function createProduct(extra: Record<string, unknown> = {}): Promise<any> {
  const r = await call(routes.createProduct, '/api/v1/products', {
    name: 'Paracétamol 500 mg',
    categoryId: medId(),
    ...extra,
  });
  expect(r.status).toBe(201);
  return r.json;
}

const auditActions = (): string[] =>
  t.deps.read
    .all<{ action: string }>('SELECT action FROM audit_log ORDER BY id')
    .map((r) => r.action);

describe('autorisation (registre)', () => {
  it('niveaux d’accès conformes', () => {
    const admins = [
      'createCategory',
      'updateCategory',
      'createLocation',
      'updateLocation',
      'archiveProduct',
      'unarchiveProduct',
      'removeBarcode',
      'putKitItems',
    ] as const;
    for (const n of admins) expect(routes[n].access).toBe('admin');
    const users = [
      'createProduct',
      'updateProduct',
      'addBarcode',
      'listProducts',
      'resolveScan',
    ] as const;
    for (const n of users) expect(routes[n].access).toBe('auth');
  });

  it('anonyme : 401 ; utilisateur : 403 sur les routes admin, accepté sur création produit', async () => {
    t.asUser(null);
    expect((await call(routes.listProducts, '/api/v1/products')).status).toBe(401);
    t.asUser({ userId, role: 'user' });
    expect(
      (
        await call(routes.createCategory, '/api/v1/categories', {
          name: 'X',
          defaultTracksLot: false,
          defaultExpiryRequired: false,
        })
      ).status,
    ).toBe(403);
    expect(
      (await call(routes.createLocation, '/api/v1/locations', { name: 'X', type: 'reserve' }))
        .status,
    ).toBe(403);
    expect((await call(routes.archiveProduct, '/api/v1/products/1/archive')).status).toBe(403);
    expect((await call(routes.removeBarcode, '/api/v1/products/1/barcodes/1')).status).toBe(403);
    expect(
      (await call(routes.putKitItems, '/api/v1/locations/1/kit-items', { items: [] })).status,
    ).toBe(403);
    await createProduct();
  });
});

describe('catégories', () => {
  it('liste les 6 catégories, crée, modifie, refuse les doublons', async () => {
    expect((await call(routes.listCategories, '/api/v1/categories')).json).toHaveLength(6);
    admin();
    const c = await call(routes.createCategory, '/api/v1/categories', {
      name: 'Laboratoire',
      defaultTracksLot: true,
      defaultExpiryRequired: false,
    });
    expect(c.status).toBe(201);
    const dup = await call(routes.createCategory, '/api/v1/categories', {
      name: 'laboratoire',
      defaultTracksLot: false,
      defaultExpiryRequired: false,
    });
    expect(dup.status).toBe(409);
    const u = await call(routes.updateCategory, `/api/v1/categories/${c.json.id}`, {
      isArchived: true,
    });
    expect(u.json.isArchived).toBe(true);
    expect(
      (await call(routes.updateCategory, '/api/v1/categories/9999', { name: 'Z' })).status,
    ).toBe(404);
    expect((await call(routes.updateCategory, `/api/v1/categories/${c.json.id}`, {})).status).toBe(
      400,
    );
    expect(auditActions()).toEqual(['CATEGORY_CREATED', 'CATEGORY_UPDATED']);
  });
});

describe('produits', () => {
  it('crée avec les défauts de la catégorie et un code-barres', async () => {
    const p = await createProduct({ barcodes: [{ value: '3400930000007' }] });
    expect(p.tracksLot).toBe(true);
    expect(p.expiryRequired).toBe(true);
    expect(p.version).toBe(1);
    expect(p.barcodes[0]).toMatchObject({ type: 'CIP13', normalized: '03400930000007' });
    expect(p.state).toBe('OK');
    expect(auditActions()).toEqual(['BARCODE_ADDED', 'PRODUCT_CREATED']);
  });

  it('refuse un code-barres déjà pris (409) sans créer le produit', async () => {
    await createProduct({ barcodes: [{ value: '3400930000007' }] });
    const r = await call(routes.createProduct, '/api/v1/products', {
      name: 'Autre',
      categoryId: medId(),
      barcodes: [{ value: '3400930000007' }],
    });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('BARCODE_TAKEN');
    const n = t.deps.read.get<{ n: number }>('SELECT COUNT(*) AS n FROM products')!.n;
    expect(n).toBe(1);
  });

  it('validation : clé inconnue, catégorie inconnue, clé GTIN invalide', async () => {
    expect(
      (
        await call(routes.createProduct, '/api/v1/products', {
          name: 'A',
          categoryId: medId(),
          foo: 1,
        })
      ).status,
    ).toBe(400);
    expect(
      (await call(routes.createProduct, '/api/v1/products', { name: 'A', categoryId: 9999 }))
        .status,
    ).toBe(400);
    const bad = await call(routes.createProduct, '/api/v1/products', {
      name: 'A',
      categoryId: medId(),
      barcodes: [{ value: '3400930000002' }],
    });
    expect(bad.status).toBe(422);
    expect(bad.json.error.code).toBe('INVALID_BARCODE');
  });

  it('recherche insensible aux accents et à la casse, y compris par code-barres', async () => {
    await createProduct({ name: 'Désinfectant Éthanol', barcodes: [{ value: '3400930000007' }] });
    await createProduct({ name: 'Gants nitrile' });
    for (const q of ['desinfectant', 'ETHANOL', 'dés éth', '3400930000007']) {
      const r = await call(routes.listProducts, `/api/v1/products?q=${encodeURIComponent(q)}`);
      expect(r.json.items.map((i: any) => i.name)).toEqual(['Désinfectant Éthanol']);
    }
    const none = await call(routes.listProducts, '/api/v1/products?q=%25');
    expect(none.json.total).toBe(0);
  });

  it('verrou optimiste : version périmée → 409 VERSION_CONFLICT', async () => {
    const p = await createProduct();
    const ok = await call(routes.updateProduct, `/api/v1/products/${p.id}`, {
      version: 1,
      name: 'Doliprane',
    });
    expect(ok.status).toBe(200);
    expect(ok.json.version).toBe(2);
    const stale = await call(routes.updateProduct, `/api/v1/products/${p.id}`, {
      version: 1,
      name: 'Autre',
    });
    expect(stale.status).toBe(409);
    expect(stale.json.error.code).toBe('VERSION_CONFLICT');
    const found = await call(routes.listProducts, '/api/v1/products?q=doliprane');
    expect(found.json.total).toBe(1);
    expect(auditActions()).toContain('PRODUCT_UPDATED');
  });

  it('archivage réservé à l’admin ; masqué par défaut', async () => {
    const p = await createProduct();
    expect((await call(routes.archiveProduct, `/api/v1/products/${p.id}/archive`)).status).toBe(
      403,
    );
    admin();
    expect((await call(routes.archiveProduct, `/api/v1/products/${p.id}/archive`)).status).toBe(
      204,
    );
    expect((await call(routes.listProducts, '/api/v1/products')).json.total).toBe(0);
    expect(
      (await call(routes.listProducts, '/api/v1/products?includeArchived=true')).json.total,
    ).toBe(1);
    expect((await call(routes.unarchiveProduct, `/api/v1/products/${p.id}/unarchive`)).status).toBe(
      204,
    );
    expect((await call(routes.archiveProduct, '/api/v1/products/9999/archive')).status).toBe(404);
    expect(auditActions()).toEqual(['PRODUCT_CREATED', 'PRODUCT_ARCHIVED', 'PRODUCT_UNARCHIVED']);
  });

  it('ajout/retrait de codes-barres', async () => {
    const p = await createProduct();
    const b = await call(routes.addBarcode, `/api/v1/products/${p.id}/barcodes`, {
      value: 'INT-0042',
    });
    expect(b.status).toBe(201);
    expect(b.json).toMatchObject({ type: 'INTERNAL', normalized: 'INT:INT-0042' });
    expect(
      (await call(routes.addBarcode, `/api/v1/products/${p.id}/barcodes`, { value: 'INT-0042' }))
        .status,
    ).toBe(409);
    expect(
      (await call(routes.addBarcode, '/api/v1/products/9999/barcodes', { value: 'X1' })).status,
    ).toBe(404);
    admin();
    expect(
      (await call(routes.removeBarcode, `/api/v1/products/${p.id}/barcodes/${b.json.id}`)).status,
    ).toBe(204);
    expect(
      (await call(routes.removeBarcode, `/api/v1/products/${p.id}/barcodes/${b.json.id}`)).status,
    ).toBe(404);
  });

  it('état et quantités : rupture, stock bas, périmé, péremption proche', async () => {
    const ids = t.deps.withTx((tx) => {
      const cat = categoryId(tx);
      const loc = insertLocation(tx, { type: 'reserve' });
      const mk = (name: string, low: number, qty: number, expiry: string | null): number => {
        const pid = insertProduct(tx, {
          name,
          createdBy: userId,
          categoryId: cat,
          lowThreshold: low,
        });
        if (qty > 0) {
          const lot = insertLot(tx, { productId: pid, lotNumber: 'L1', expiryDate: expiry });
          insertMovement(tx, { type: 'ENTREE', lotId: lot, userId, quantity: qty, to: loc });
        }
        return pid;
      };
      return {
        loc,
        rupture: mk('Rupture', 5, 0, null),
        bas: mk('Bas', 5, 3, null),
        perime: mk('Perime', 0, 4, '2026-11-01'),
        proche: mk('Proche', 0, 4, '2026-12-15'),
        ok: mk('Ok', 2, 10, '2027-12-01'),
      };
    });
    const state = async (id: number): Promise<string> =>
      (await call(routes.getProduct, `/api/v1/products/${id}`)).json.state;
    expect(await state(ids.rupture)).toBe('RUPTURE');
    expect(await state(ids.bas)).toBe('STOCK_BAS');
    expect(await state(ids.perime)).toBe('PERIME');
    expect(await state(ids.proche)).toBe('PEREMPTION_PROCHE');
    expect(await state(ids.ok)).toBe('OK');
    const bas = await call(routes.listProducts, '/api/v1/products?state=STOCK_BAS');
    expect(bas.json.items.map((i: any) => i.name)).toEqual(['Bas']);
    const inLoc = await call(
      routes.listProducts,
      `/api/v1/products?locationId=${ids.loc}&sort=-totalQty`,
    );
    expect(inLoc.json.items[0].name).toBe('Ok');
    expect(inLoc.json.items).toHaveLength(4);
    const detail = (await call(routes.getProduct, `/api/v1/products/${ids.ok}`)).json;
    expect(detail.totalQty).toBe(10);
    expect(detail.hadStock).toBe(true);
    expect(detail.stockLines).toHaveLength(1);
    expect((await call(routes.getProduct, '/api/v1/products/99999')).status).toBe(404);
  });
});

describe('emplacements', () => {
  it('crée, modifie, vérifie la périodicité et le retard de contrôle', async () => {
    admin();
    const bad = await call(routes.createLocation, '/api/v1/locations', {
      name: 'Réserve 2',
      type: 'reserve',
      checkPeriodDays: 7,
    });
    expect(bad.status).toBe(400);
    const k = await call(routes.createLocation, '/api/v1/locations', {
      name: 'Trousse A',
      type: 'trousse_urgence',
      checkPeriodDays: 10,
    });
    expect(k.status).toBe(201);
    expect(k.json.checkOverdueDays).toBe(0);
    t.clock.advance(15 * 86_400_000);
    const list = await call(routes.listLocations, '/api/v1/locations');
    expect(list.json.find((l: any) => l.id === k.json.id).checkOverdueDays).toBe(5);
    expect(
      (await call(routes.createLocation, '/api/v1/locations', { name: 'trousse a', type: 'autre' }))
        .status,
    ).toBe(409);
    const toReserve = await call(routes.updateLocation, `/api/v1/locations/${k.json.id}`, {
      type: 'reserve',
    });
    expect(toReserve.json).toMatchObject({
      type: 'reserve',
      checkPeriodDays: null,
      checkOverdueDays: null,
    });
    const invalid = await call(routes.updateLocation, `/api/v1/locations/${k.json.id}`, {
      checkPeriodDays: 3,
    });
    expect(invalid.status).toBe(400);
  });

  it('refuse d’archiver un emplacement qui contient du stock', async () => {
    const loc = t.deps.withTx((tx) => {
      const l = insertLocation(tx);
      const p = insertProduct(tx, { createdBy: userId });
      const lot = insertLot(tx, { productId: p });
      insertMovement(tx, { type: 'ENTREE', lotId: lot, userId, quantity: 2, to: l });
      return l;
    });
    admin();
    expect(
      (await call(routes.updateLocation, `/api/v1/locations/${loc}`, { isArchived: true })).status,
    ).toBe(409);
    expect(
      (await call(routes.updateLocation, '/api/v1/locations/9999', { name: 'x' })).status,
    ).toBe(404);
    const empty = t.deps.withTx((tx) => insertLocation(tx));
    expect(
      (await call(routes.updateLocation, `/api/v1/locations/${empty}`, { isArchived: true })).json
        .isArchived,
    ).toBe(true);
    const visible = await call(routes.listLocations, '/api/v1/locations');
    expect(visible.json.find((l: any) => l.id === empty)).toBeUndefined();
  });
});

describe('contenu des trousses', () => {
  it('remplace le contenu (admin), audité, refuse non-trousse et produit archivé', async () => {
    const { kit, other, p1, p2 } = t.deps.withTx((tx) => ({
      kit: insertLocation(tx, { type: 'trousse_urgence' }),
      other: insertLocation(tx, { type: 'reserve' }),
      p1: insertProduct(tx, { name: 'Adrénaline', createdBy: userId }),
      p2: insertProduct(tx, { name: 'Atropine', createdBy: userId }),
    }));
    expect((await call(routes.getKitItems, `/api/v1/locations/${kit}/kit-items`)).json).toEqual([]);
    admin();
    const put = await call(routes.putKitItems, `/api/v1/locations/${kit}/kit-items`, {
      items: [
        { productId: p2, targetQty: 2 },
        { productId: p1, targetQty: 3 },
      ],
    });
    expect(put.status).toBe(200);
    expect(put.json.map((i: any) => i.productName)).toEqual(
      ['adrénaline', 'atropine'].map((n) => n[0]!.toUpperCase() + n.slice(1)),
    );
    const again = await call(routes.putKitItems, `/api/v1/locations/${kit}/kit-items`, {
      items: [{ productId: p1, targetQty: 1 }],
    });
    expect(again.json).toHaveLength(1);
    expect(auditActions().filter((a) => a === 'KIT_ITEMS_UPDATED')).toHaveLength(2);
    expect(
      (await call(routes.putKitItems, `/api/v1/locations/${other}/kit-items`, { items: [] }))
        .status,
    ).toBe(400);
    expect((await call(routes.getKitItems, `/api/v1/locations/${other}/kit-items`)).status).toBe(
      400,
    );
    expect(
      (await call(routes.putKitItems, '/api/v1/locations/9999/kit-items', { items: [] })).status,
    ).toBe(404);
    expect(
      (
        await call(routes.putKitItems, `/api/v1/locations/${kit}/kit-items`, {
          items: [{ productId: 9999, targetQty: 1 }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(routes.putKitItems, `/api/v1/locations/${kit}/kit-items`, {
          items: [
            { productId: p1, targetQty: 1 },
            { productId: p1, targetQty: 2 },
          ],
        })
      ).status,
    ).toBe(400);
    // les lignes précédentes sont conservées après un échec
    expect(
      (await call(routes.getKitItems, `/api/v1/locations/${kit}/kit-items`)).json,
    ).toHaveLength(1);
  });
});

describe('/scan/resolve', () => {
  it('résout un GTIN connu, un code interne, un code inconnu', async () => {
    const p = await createProduct({ barcodes: [{ value: '3400930000007' }, { value: 'INT-7' }] });
    const r = await call(routes.resolveScan, '/api/v1/scan/resolve', { raw: '3400930000007' });
    expect(r.status).toBe(200);
    expect(r.json.parsed).toMatchObject({ kind: 'GTIN', gtin14: '03400930000007' });
    expect(r.json.product).toMatchObject({
      id: p.id,
      name: 'Paracétamol 500 mg',
      isArchived: false,
    });
    const i = await call(routes.resolveScan, '/api/v1/scan/resolve', { raw: 'INT-7' });
    expect(i.json.product.id).toBe(p.id);
    const unknown = await call(routes.resolveScan, '/api/v1/scan/resolve', {
      raw: '4006381333931',
    });
    expect(unknown.status).toBe(200);
    expect(unknown.json.product).toBeUndefined();
  });

  it('422 INVALID_BARCODE (clé fausse), 400 caractères interdits, 401 anonyme', async () => {
    const bad = await call(routes.resolveScan, '/api/v1/scan/resolve', { raw: '4006381333932' });
    expect(bad.status).toBe(422);
    expect(bad.json.error.code).toBe('INVALID_BARCODE');
    expect(
      (await call(routes.resolveScan, '/api/v1/scan/resolve', { raw: 'abc\u0007' })).status,
    ).toBe(400);
    t.asUser(null);
    expect(
      (await call(routes.resolveScan, '/api/v1/scan/resolve', { raw: '4006381333931' })).status,
    ).toBe(401);
  });

  it('signale un produit archivé', async () => {
    const p = await createProduct({ barcodes: [{ value: '3400930000007' }] });
    admin();
    await call(routes.archiveProduct, `/api/v1/products/${p.id}/archive`);
    const r = await call(routes.resolveScan, '/api/v1/scan/resolve', { raw: '3400930000007' });
    expect(r.json.warnings).toContain('PRODUCT_ARCHIVED');
  });
});
