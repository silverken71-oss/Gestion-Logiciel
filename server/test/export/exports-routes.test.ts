import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../helpers/test-app.js';
import {
  insertLocation,
  insertLot,
  insertMovement,
  insertProduct,
  insertUser,
} from '../helpers/fixtures.js';
import { localDayStartUtc, localToday } from '../../src/export/report-definitions.js';

let t: TestApp;
let adminId: number;
let userId: number;
let reserve: number;
let kit: number;

const INJECTION = '=HYPERLINK("http://evil.example","clic")';

beforeEach(async () => {
  t = await createTestApp();
  t.deps.withTx((tx) => {
    adminId = insertUser(tx, { username: 'admin1', role: 'admin', displayName: 'Dr Admin' });
    userId = insertUser(tx, { username: 'infirmier', role: 'user', displayName: 'Inf. Claire' });
    tx.run("UPDATE settings SET value_json = '\"Cabinet du Parc\"' WHERE key = 'cabinetName'");
    reserve = insertLocation(tx, { name: 'Réserve' });
    kit = insertLocation(tx, { name: 'Trousse urgence', type: 'trousse_urgence' });

    const para = insertProduct(tx, { name: 'Paracétamol', createdBy: adminId, lowThreshold: 10 });
    tx.run(
      "UPDATE products SET target_qty = 30, pack_size = 8, supplier = 'Grossiste A' WHERE id = ?",
      [para],
    );
    const lotPara = insertLot(tx, { productId: para, lotNumber: 'P1', expiryDate: '2027-06-30' });
    insertMovement(tx, { type: 'ENTREE', lotId: lotPara, userId, quantity: 5, to: reserve });

    const evil = insertProduct(tx, { name: INJECTION, createdBy: adminId });
    const lotEvil = insertLot(tx, { productId: evil, lotNumber: 'E1', expiryDate: '2026-12-10' });
    insertMovement(tx, {
      type: 'ENTREE',
      lotId: lotEvil,
      userId,
      quantity: 4,
      to: reserve,
    });

    const morphine = insertProduct(tx, { name: 'Morphine 10 mg', createdBy: adminId });
    tx.run('UPDATE products SET narcotic = 1 WHERE id = ?', [morphine]);
    const lotM = insertLot(tx, { productId: morphine, lotNumber: 'M1', expiryDate: '2026-11-01' });
    insertMovement(tx, { type: 'ENTREE', lotId: lotM, userId, quantity: 2, to: reserve });

    // Trousse : 3 adrénaline attendues, 1 présente, aucune ailleurs.
    const adre = insertProduct(tx, { name: 'Adrénaline 1 mg', createdBy: adminId });
    tx.run('INSERT INTO kit_items (location_id, product_id, target_qty) VALUES (?, ?, 3)', [
      kit,
      adre,
    ]);
    const lotA = insertLot(tx, { productId: adre, lotNumber: 'A1', expiryDate: '2028-01-01' });
    insertMovement(tx, { type: 'ENTREE', lotId: lotA, userId, quantity: 1, to: kit });

    // Échantillon sous seuil : exclu de la liste à commander.
    const sample = insertProduct(tx, {
      name: 'Échantillon crème',
      createdBy: adminId,
      lowThreshold: 5,
    });
    tx.run('UPDATE products SET sample = 1 WHERE id = ?', [sample]);
  });
});

afterEach(async () => {
  await t.close();
});

const get = (url: string) => t.app.inject({ method: 'GET', url });

describe('GET /exports/:report — contrôle d’accès', () => {
  it('anonyme → 401', async () => {
    t.asUser(null);
    expect((await get('/api/v1/exports/stock?format=csv')).statusCode).toBe(401);
  });

  it('utilisateur : stock autorisé, mouvements et audit réservés à l’admin', async () => {
    t.asUser({ userId, role: 'user' });
    expect((await get('/api/v1/exports/stock?format=csv')).statusCode).toBe(200);
    expect((await get('/api/v1/exports/movements?format=csv')).statusCode).toBe(403);
    expect((await get('/api/v1/exports/audit?format=xlsx')).statusCode).toBe(403);
  });

  it('compte désactivé ou mot de passe à changer → refus', async () => {
    t.asUser({ userId, role: 'user', isActive: false });
    expect((await get('/api/v1/exports/stock?format=csv')).statusCode).toBe(401);
    t.asUser({ userId, role: 'user', mustChangePassword: true });
    expect((await get('/api/v1/exports/stock?format=csv')).statusCode).toBe(403);
  });

  it('paramètres invalides → 400 ; rapport inconnu → 400 ; inventaire absent → 404', async () => {
    t.asUser({ userId, role: 'user' });
    expect((await get('/api/v1/exports/stock?format=docx')).statusCode).toBe(400);
    expect((await get('/api/v1/exports/stock')).statusCode).toBe(400);
    expect((await get('/api/v1/exports/stock?format=csv&locationId=abc')).statusCode).toBe(400);
    expect((await get("/api/v1/exports/stock?format=csv&locationId=1' OR 1=1")).statusCode).toBe(
      400,
    );
    expect((await get('/api/v1/exports/stock?format=csv&extra=1')).statusCode).toBe(400);
    expect((await get('/api/v1/exports/..%2fbackups?format=csv')).statusCode).toBe(400);
    expect((await get('/api/v1/exports/inventory-999?format=csv')).statusCode).toBe(404);
    expect((await get('/api/v1/exports/kit-check-999?format=pdf')).statusCode).toBe(404);
  });
});

describe('GET /exports/stock', () => {
  it('CSV : en-tête EF-83, injection neutralisée, mention stupéfiants, audit', async () => {
    t.asUser({ userId, role: 'user' });
    const res = await get('/api/v1/exports/stock?format=csv');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="stock-2026-11-27.csv"');
    expect(res.headers['cache-control']).toBe('no-store');
    const raw = res.rawPayload;
    expect([...raw.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = raw.toString('utf8');
    expect(text).toContain('Cabinet du Parc');
    expect(text).toContain('Édité le 27/11/2026 09:00 par Inf. Claire');
    expect(text).toContain(`"'=HYPERLINK(""http://evil.example"",""clic"")";`);
    expect(text).not.toMatch(/(^|;)=HYPERLINK/m);
    expect(text).toContain('Morphine 10 mg [STUPÉFIANT]');
    expect(text).toContain('registre officiel');
    expect(text).toMatch(/Paracétamol;Médicament;Réserve;P1;30\/06\/2027;5;Stock bas/);
    expect(text).toMatch(
      /Morphine 10 mg \[STUPÉFIANT\];Médicament;Réserve;M1;01\/11\/2026;2;Périmé/,
    );
    expect(text).toContain('Périme dans 13 j');

    const audit = t.deps.read.all<{ action: string; user_id: number; data_json: string }>(
      "SELECT action, user_id, data_json FROM audit_log WHERE action = 'EXPORT_DONE'",
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]!.user_id).toBe(userId);
    expect(JSON.parse(audit[0]!.data_json)).toMatchObject({ report: 'stock', format: 'csv' });
  });

  it('filtre par emplacement', async () => {
    t.asUser({ userId, role: 'user' });
    const text = (await get(`/api/v1/exports/stock?format=csv&locationId=${kit}`)).body;
    expect(text).toContain('Adrénaline');
    expect(text).not.toContain('Paracétamol');
    expect(text).toContain('Emplacement : Trousse urgence');
  });

  it('xlsx : archive valide, chaînes inline, aucune formule', async () => {
    t.asUser({ userId, role: 'user' });
    const res = await get('/api/v1/exports/stock?format=xlsx');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const files = unzipSync(new Uint8Array(res.rawPayload));
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!);
    expect(sheet).not.toMatch(/<f[\s>]/);
    expect(sheet).toContain('&apos;=HYPERLINK(&quot;http://evil.example&quot;');
    expect(sheet).toContain('Cabinet du Parc');
  });

  it('PDF : document généré', async () => {
    t.asUser({ userId, role: 'user' });
    const res = await get('/api/v1/exports/stock?format=pdf');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.rawPayload.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(res.rawPayload.toString('latin1')).not.toContain('/JavaScript');
  });
});

describe('autres rapports', () => {
  it('liste à commander : arrondi au conditionnement, trousse incluse, échantillon exclu', async () => {
    t.asUser({ userId, role: 'user' });
    const text = (await get('/api/v1/exports/orders?format=csv')).body;
    // Cible 30 − stock 5 = 25 → 32 (conditionnement 8).
    expect(text).toMatch(/Grossiste A;Paracétamol;5;10;30;32;unité;Stock bas/);
    // Trousse : 2 manquantes, aucun stock ailleurs.
    expect(text).toMatch(/Sans fournisseur;Adrénaline 1 mg;1;0;0;2;unité;Trousse incomplète/);
    expect(text).not.toContain('Échantillon');
    expect(text.indexOf('Grossiste A')).toBeLessThan(text.indexOf('Sans fournisseur;'));
  });

  it('péremptions : périmés et proches, triés par date', async () => {
    t.asUser({ userId, role: 'user' });
    const text = (await get('/api/v1/exports/expiry?format=csv')).body;
    expect(text).toMatch(/Morphine 10 mg \[STUPÉFIANT\];M1;01\/11\/2026;-26;Réserve;2;Périmé/);
    expect(text).toContain('E1;10/12/2026;13;Réserve;4;Périme dans 13 j');
    expect(text).not.toContain('Paracétamol'); // 30/06/2027 > horizon 90 j
    expect(text.indexOf('M1')).toBeLessThan(text.indexOf('E1'));
  });

  it('mouvements (admin) avec filtres utilisateur et période', async () => {
    t.asUser({ userId: adminId, role: 'admin' });
    const all = (await get('/api/v1/exports/movements?format=csv')).body;
    expect(all).toContain('Entrée');
    expect(all).toContain('Inf. Claire');
    expect(all).toContain('Morphine 10 mg [STUPÉFIANT]');
    const none = (await get(`/api/v1/exports/movements?format=csv&userId=${adminId}`)).body;
    expect(none).not.toContain('Entrée');
    const past = (await get('/api/v1/exports/movements?format=csv&from=2025-01-01&to=2025-12-31'))
      .body;
    expect(past).not.toContain('Entrée');
    const xlsx = await get('/api/v1/exports/movements?format=xlsx');
    expect(xlsx.statusCode).toBe(200);
  });

  it('audit (admin)', async () => {
    t.asUser({ userId: adminId, role: 'admin' });
    await get('/api/v1/exports/stock?format=csv');
    const text = (await get('/api/v1/exports/audit?format=csv')).body;
    expect(text).toContain('EXPORT_DONE');
    expect(text).toContain('Dr Admin');
  });

  it('inventaire et contrôle de trousse', async () => {
    t.deps.withTx((tx) => {
      tx.run(
        `INSERT INTO inventory_sessions (id, location_id, status, started_by, started_at)
         VALUES (7, ?, 'EN_COURS', ?, '2026-11-27T08:00:00.000Z')`,
        [reserve, adminId],
      );
      const lot = tx.get<{ id: number }>("SELECT id FROM lots WHERE lot_number = 'P1'")!.id;
      tx.run(
        `INSERT INTO inventory_lines (session_id, lot_id, location_id, counted_qty, counted_by, counted_at)
         VALUES (7, ?, ?, 3, ?, '2026-11-27T08:10:00.000Z')`,
        [lot, reserve, userId],
      );
      const adre = tx.get<{ id: number }>("SELECT id FROM products WHERE name LIKE 'Adré%'")!.id;
      tx.run(
        `INSERT INTO kit_checks (id, location_id, user_id, checked_at, result, note)
         VALUES (3, ?, ?, '2026-11-27T08:20:00.000Z', 'NON_CONFORME', '@note')`,
        [kit, userId],
      );
      tx.run(
        `INSERT INTO kit_check_lines (check_id, product_id, expected_qty, present_qty, nearest_expiry, conforming)
         VALUES (3, ?, 3, 1, '2028-01-01', 0)`,
        [adre],
      );
    });
    t.asUser({ userId, role: 'user' });
    const inv = (await get('/api/v1/exports/inventory-7?format=csv')).body;
    expect(inv).toContain('Paracétamol;Réserve;P1;30/06/2027;3;5;-2');
    const check = await get('/api/v1/exports/kit-check-3?format=csv');
    expect(check.headers['content-disposition']).toContain('kit-check-3-2026-11-27.csv');
    expect(check.body).toContain('Adrénaline 1 mg;3;1;01/01/2028;Non');
    expect(check.body).toContain('Note : @note');
  });
});

describe('dates locales', () => {
  it('jour local et début de journée dans le fuseau', () => {
    expect(localToday(new Date('2026-11-27T23:30:00.000Z'), 'Europe/Paris')).toBe('2026-11-28');
    expect(localDayStartUtc('2026-11-28', 'Europe/Paris')).toBe('2026-11-27T23:00:00.000Z');
    expect(localDayStartUtc('2026-07-01', 'Europe/Paris')).toBe('2026-06-30T22:00:00.000Z');
    expect(localDayStartUtc('2026-03-29', 'Europe/Paris')).toBe('2026-03-28T23:00:00.000Z');
  });
});
