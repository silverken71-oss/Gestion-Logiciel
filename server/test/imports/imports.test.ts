import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IMPORT_LIMITS } from '@gestion-stock/shared/schemas/imports';
import { createTestApp, type TestApp } from '../helpers/test-app.js';
import { insertProduct, insertUser } from '../helpers/fixtures.js';
import { decodeCsv, parseCsv } from '../../src/modules/imports/csv-parse.js';
import { IMPORT_TOKEN_TTL_MS, searchKey } from '../../src/modules/imports/service.js';

let t: TestApp;
let adminId: number;
let userId: number;

beforeEach(async () => {
  t = await createTestApp();
  t.deps.withTx((tx) => {
    adminId = insertUser(tx, { username: 'admin1', role: 'admin' });
    userId = insertUser(tx, { username: 'user1', role: 'user' });
  });
  t.asUser({ userId: adminId, role: 'admin' });
});

afterEach(async () => {
  await t.close();
});

const HEADER =
  'Nom;Catégorie;Unité;Conditionnement;Seuil bas;Quantité cible;Fournisseur;Suivi lot;Stupéfiant;Code-barres;Notes';
const VALID = [
  HEADER,
  'Paracétamol 500 mg;Médicament;boîte;2;3;10;Grossiste A;;non;3400930000001;',
  '"Compresses ""stériles""; 10x10";consommable médical;paquet;1;5;20;;non;non;;Rangées en salle 2',
  '=HYPERLINK("http://evil.example");Autre;;;;;;;;;',
].join('\r\n');

function post(body: string | Buffer, query: string, contentType = 'text/csv') {
  return t.app.inject({
    method: 'POST',
    url: `/api/v1/imports/products?${query}`,
    headers: { 'content-type': contentType },
    payload: body,
  });
}

function productCount(): number {
  return t.deps.read.get<{ n: number }>('SELECT COUNT(*) AS n FROM products')!.n;
}

/** Clé GS1 correcte pour le corps donné (EAN-13). */
function ean13(body12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(body12[i]) * (i % 2 === 0 ? 1 : 3);
  return body12 + String((10 - (sum % 10)) % 10);
}
const GOOD_EAN = ean13('340093000000');
const VALID_FILE = VALID.replace('3400930000001', GOOD_EAN);

describe('parseur CSV et encodage', () => {
  it('détecte UTF-8 (avec ou sans BOM), Windows-1252 et UTF-16', () => {
    expect(decodeCsv(Buffer.from('﻿Nom;Catégorie', 'utf8'))).toEqual({
      text: 'Nom;Catégorie',
      encoding: 'utf-8',
    });
    expect(decodeCsv(Buffer.from('Nom;Catégorie', 'utf8')).encoding).toBe('utf-8');
    const cp1252 = Buffer.from([0x43, 0x61, 0x74, 0xe9, 0x67, 0x80, 0x9c]); // Catég€œ
    expect(decodeCsv(cp1252)).toEqual({ text: 'Catég€œ', encoding: 'windows-1252' });
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Nom;é', 'utf16le')]);
    expect(decodeCsv(utf16)).toEqual({ text: 'Nom;é', encoding: 'utf-16le' });
  });

  it('RFC 4180 : guillemets, séparateurs, fins de ligne, lignes vides', () => {
    const { rows, delimiter } = parseCsv('a;"b;c";"d ""e"""\n\n"f\ng";h\r\ni;j\rk;l');
    expect(delimiter).toBe(';');
    expect(rows).toEqual([
      ['a', 'b;c', 'd "e"'],
      ['f\ng', 'h'],
      ['i', 'j'],
      ['k', 'l'],
    ]);
    expect(parseCsv('a,b\n1,2').rows).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a\tb\n1\t2').delimiter).toBe('\t');
  });

  it('refuse guillemet non fermé et dépassements de limites', () => {
    expect(() => parseCsv('a;"b\n1;2')).toThrow(/Guillemet/);
    expect(() => parseCsv(Array.from({ length: 31 }, () => 'x').join(';'))).toThrow(/colonnes/);
    expect(() => parseCsv(`a\n${'x'.repeat(IMPORT_LIMITS.maxCellLength + 1)}`)).toThrow(
      /caractères/,
    );
    expect(() => parseCsv(`"${'x'.repeat(IMPORT_LIMITS.maxCellLength + 1)}"`)).toThrow(
      /caractères/,
    );
    expect(() => parseCsv(`a\n${'1\n'.repeat(IMPORT_LIMITS.maxRows + 1)}`)).toThrow(/lignes/);
    expect(parseCsv(`a\n${'1\n'.repeat(IMPORT_LIMITS.maxRows)}`).rows).toHaveLength(
      IMPORT_LIMITS.maxRows + 1,
    );
  });

  it('clé de recherche sans accents', () => {
    expect(searchKey(' Éosine Aqueuse ')).toBe('eosine aqueuse');
  });
});

describe('GET /imports/products/template.csv', () => {
  it('admin : modèle CSV UTF-8 BOM ; utilisateur : 403 ; anonyme : 401', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/imports/products/template.csv' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toContain('modele-import-produits.csv');
    expect([...res.rawPayload.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(res.body).toContain('nom;categorie;unite');
    // Le modèle est lui-même importable.
    const dry = await post(res.rawPayload, 'mode=dry-run');
    expect(dry.json()).toMatchObject({ validRows: 1, errors: [] });

    t.asUser({ userId, role: 'user' });
    expect(
      (await t.app.inject({ method: 'GET', url: '/api/v1/imports/products/template.csv' }))
        .statusCode,
    ).toBe(403);
    t.asUser(null);
    expect(
      (await t.app.inject({ method: 'GET', url: '/api/v1/imports/products/template.csv' }))
        .statusCode,
    ).toBe(401);
  });
});

describe('POST /imports/products', () => {
  it('dry-run puis commit : import complet en une transaction, audit', async () => {
    const dry = await post(VALID_FILE, 'mode=dry-run');
    expect(dry.statusCode).toBe(200);
    const report = dry.json();
    expect(report).toMatchObject({ mode: 'dry-run', totalRows: 3, validRows: 3, errors: [] });
    expect(report.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(productCount()).toBe(0);

    const commit = await post(VALID_FILE, `mode=commit&token=${report.token}`);
    expect(commit.statusCode).toBe(200);
    expect(commit.json()).toEqual({ mode: 'commit', imported: 3 });

    const rows = t.deps.read.all<Record<string, unknown>>(
      `SELECT p.name, p.name_search, c.name AS category, p.stock_unit, p.pack_size, p.low_threshold,
              p.target_qty, p.supplier, p.tracks_lot, p.expiry_required, p.notes, p.created_by
         FROM products p JOIN categories c ON c.id = p.category_id ORDER BY p.id`,
    );
    expect(rows[0]).toMatchObject({
      name: 'Paracétamol 500 mg',
      name_search: 'paracetamol 500 mg',
      category: 'Médicament',
      stock_unit: 'boîte',
      pack_size: 2,
      low_threshold: 3,
      target_qty: 10,
      supplier: 'Grossiste A',
      tracks_lot: 1, // défaut de la catégorie
      expiry_required: 1,
      created_by: adminId,
    });
    expect(rows[1]).toMatchObject({
      name: 'Compresses "stériles"; 10x10',
      category: 'Consommable médical',
      tracks_lot: 0,
      notes: 'Rangées en salle 2',
    });
    // Stocké tel quel ; neutralisé à l'export.
    expect(rows[2]).toMatchObject({
      name: '=HYPERLINK("http://evil.example")',
      stock_unit: 'unité',
    });
    expect(
      t.deps.read.get<{ type: string; normalized: string }>(
        'SELECT type, normalized FROM barcodes',
      ),
    ).toEqual({ type: 'CIP13', normalized: `0${GOOD_EAN}` });

    const audit = t.deps.read.get<{ data_json: string }>(
      "SELECT data_json FROM audit_log WHERE action = 'IMPORT_DONE'",
    );
    expect(JSON.parse(audit!.data_json)).toMatchObject({ imported: 3, encoding: 'utf-8' });

    // Jeton à usage unique.
    const again = await post(VALID_FILE, `mode=commit&token=${report.token}`);
    expect(again.statusCode).toBe(422);
    expect(productCount()).toBe(3);
  });

  it('rapport d’erreurs ligne par ligne, pas de jeton, rien importé', async () => {
    t.deps.withTx((tx) => insertProduct(tx, { name: 'Doliprane', createdBy: adminId }));
    const file = [
      'nom;categorie;seuil_bas;stupefiant;code_barres;notes',
      ';Médicament;;;;',
      'Doliprane;Médicament;;;;',
      'Produit A;Inconnue;;;;',
      'Produit B;Autre;-3;peut-être;3400930000001;',
      `Produit C;Autre;;;;${'n'.repeat(141)}`,
      'produit d;Autre;;;12345678;',
      'Produit D;Autre;;;;',
      'Produit E;Autre;;;INT-1;',
      'Produit F;Autre;;;INT-1;',
    ].join('\n');
    const res = await post(file, 'mode=dry-run');
    expect(res.statusCode).toBe(200);
    interface Err {
      row: number;
      column: string | null;
      message: string;
    }
    const report = res.json<{
      token: string | null;
      totalRows: number;
      validRows: number;
      errors: Err[];
    }>();
    expect(report.token).toBeNull();
    expect(report.totalRows).toBe(9);
    expect(report.validRows).toBe(1); // seule « Produit E » est valide
    const byRow = (row: number): Err[] => report.errors.filter((e) => e.row === row);
    expect(byRow(2)[0]).toMatchObject({ column: 'nom', message: 'Valeur obligatoire' });
    expect(byRow(3)[0]).toMatchObject({ column: 'nom', message: 'Produit déjà existant' });
    expect(byRow(4)[0]?.message).toContain('Catégorie inconnue');
    expect(byRow(5).map((e) => e.column)).toEqual(['seuil_bas', 'stupefiant', 'code_barres']);
    expect(byRow(6)[0]).toMatchObject({ column: 'notes' });
    expect(byRow(7)[0]).toMatchObject({ column: 'code_barres' });
    expect(byRow(8)[0]?.message).toContain('double');
    expect(byRow(10)[0]?.message).toContain('ligne 9');
    expect(productCount()).toBe(1);
  });

  it('en-tête : colonne inconnue ou obligatoire absente', async () => {
    const res = await post('nom;couleur\nA;rouge', 'mode=dry-run');
    const report = res.json();
    expect(report.token).toBeNull();
    expect(report.errors).toEqual(
      expect.arrayContaining([
        { row: 1, column: 'couleur', message: 'Colonne inconnue' },
        { row: 1, column: 'categorie', message: 'Colonne obligatoire absente' },
      ]),
    );
  });

  it('Windows-1252 (export Excel) correctement décodé', async () => {
    const cp1252 = Buffer.from('nom;categorie\r\nSérum physiologique;Hygiène\r\n', 'latin1');
    const dry = (await post(cp1252, 'mode=dry-run')).json();
    expect(dry).toMatchObject({ validRows: 1, errors: [] });
    expect((await post(cp1252, `mode=commit&token=${dry.token}`)).statusCode).toBe(200);
    expect(t.deps.read.get<{ name: string }>('SELECT name FROM products')!.name).toBe(
      'Sérum physiologique',
    );
  });

  it('commit refusé : jeton inconnu, fichier modifié, autre admin, jeton expiré', async () => {
    const file = 'nom;categorie\nGants;Hygiène\n';
    expect((await post(file, 'mode=commit&token=AAAAAAAAAAAAAAAAAAAAAAAA')).statusCode).toBe(422);

    let token = (await post(file, 'mode=dry-run')).json().token as string;
    const modified = await post(
      'nom;categorie\nGants nitrile;Hygiène\n',
      `mode=commit&token=${token}`,
    );
    expect(modified.statusCode).toBe(422);
    expect(modified.json().error.code).toBe('IMPORT_INVALID');

    token = (await post(file, 'mode=dry-run')).json().token as string;
    let otherAdmin = 0;
    t.deps.withTx((tx) => {
      otherAdmin = insertUser(tx, { username: 'admin2', role: 'admin' });
    });
    t.asUser({ userId: otherAdmin, role: 'admin' });
    expect((await post(file, `mode=commit&token=${token}`)).statusCode).toBe(422);

    t.asUser({ userId: adminId, role: 'admin' });
    token = (await post(file, 'mode=dry-run')).json().token as string;
    t.clock.advance(IMPORT_TOKEN_TTL_MS + 1000);
    expect((await post(file, `mode=commit&token=${token}`)).statusCode).toBe(422);
    expect(productCount()).toBe(0);
  });

  it('tout ou rien : un conflit apparu entre dry-run et commit annule tout', async () => {
    const file = `nom;categorie;code_barres\nA;Autre;\nB;Autre;${GOOD_EAN}\n`;
    const token = (await post(file, 'mode=dry-run')).json().token as string;
    t.deps.withTx((tx) => {
      const p = insertProduct(tx, { name: 'Autre produit', createdBy: adminId });
      tx.run(
        "INSERT INTO barcodes (product_id, type, value, normalized, created_at) VALUES (?, 'EAN13', ?, ?, '2026-11-27T08:00:00.000Z')",
        [p, GOOD_EAN, `0${GOOD_EAN}`],
      );
    });
    const res = await post(file, `mode=commit&token=${token}`);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.details.errors[0]).toMatchObject({ row: 3, column: 'code_barres' });
    expect(productCount()).toBe(1);
    expect(
      t.deps.read.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'IMPORT_DONE'",
      )!.n,
    ).toBe(0);
  });

  it('sécurité : rôle, type de contenu, taille, lignes, paramètres', async () => {
    t.asUser({ userId, role: 'user' });
    expect((await post('nom;categorie\nA;Autre', 'mode=dry-run')).statusCode).toBe(403);
    t.asUser(null);
    expect((await post('nom;categorie\nA;Autre', 'mode=dry-run')).statusCode).toBe(401);
    t.asUser({ userId: adminId, role: 'admin' });

    expect((await post('{"nom":"A"}', 'mode=dry-run', 'application/json')).statusCode).toBe(415);
    expect((await post('nom;categorie\nA;Autre', 'mode=delete')).statusCode).toBe(400);
    expect((await post('nom;categorie\nA;Autre', 'mode=commit')).statusCode).toBe(400);
    expect((await post('nom;categorie\nA;Autre', 'mode=commit&token=../../x')).statusCode).toBe(
      400,
    );

    const big = Buffer.alloc(IMPORT_LIMITS.maxBytes + 1, 0x61);
    expect((await post(big, 'mode=dry-run')).statusCode).toBe(413);

    const tooMany = `nom;categorie\n${Array.from({ length: IMPORT_LIMITS.maxRows + 1 }, (_, i) => `P${i};Autre`).join('\n')}`;
    const rows = await post(tooMany, 'mode=dry-run');
    expect(rows.statusCode).toBe(422);
    expect(rows.json().error.message).toContain('5000');

    expect((await post('', 'mode=dry-run')).statusCode).toBeGreaterThanOrEqual(400);
    const ctrl = (await post('nom;categorie\nA\u0007b;Autre', 'mode=dry-run')).json();
    expect(ctrl.errors[0]).toMatchObject({ row: 2, column: 'nom' });
    expect(productCount()).toBe(0);
  });

  it('500 lignes : rapport et import en un seul passage', async () => {
    const file = `nom;categorie;seuil_bas\n${Array.from({ length: 500 }, (_, i) => `Produit ${i};Consommable médical;${i % 7}`).join('\n')}`;
    const dry = (await post(file, 'mode=dry-run')).json();
    expect(dry).toMatchObject({ totalRows: 500, validRows: 500 });
    expect((await post(file, `mode=commit&token=${dry.token}`)).json().imported).toBe(500);
    expect(productCount()).toBe(500);
  });
});
