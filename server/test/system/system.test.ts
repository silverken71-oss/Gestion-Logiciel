import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { setSystemInfoProvider } from '../../src/modules/system/service.js';
import {
  insertLocation,
  insertLot,
  insertMovement,
  insertProduct,
  insertUser,
} from '../helpers/fixtures.js';
import { appVersion } from '../../src/modules/system/version.js';
import { verificationCode } from '../../src/tls/verification-code.js';
import { createTestApp, type TestApp } from '../helpers/test-app.js';

const API = '/api/v1';
const open: TestApp[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

async function setup(): Promise<{ t: TestApp; adminId: number }> {
  const t = await createTestApp();
  open.push(t);
  const adminId = t.deps.withTx((tx) => insertUser(tx, { role: 'admin' }));
  t.asUser({ userId: adminId, role: 'admin' });
  return { t, adminId };
}

describe('GET /system/info', () => {
  it('renvoie version, taille de base, dernier HMAC et infos du fournisseur TLS', async () => {
    const { t } = await setup();
    t.deps.withTx((tx) => t.deps.audit.record(tx, null, { action: 'SYSTEM_STARTED' }));
    setSystemInfoProvider(t.deps, {
      lanUrls: () => ['https://192.168.1.20:8443'],
      caFingerprintSha256: () => 'AB:CD',
      publicExposureWarning: () => true,
    });
    const res = await t.app.inject({ method: 'GET', url: `${API}/system/info` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      version: appVersion(),
      lanUrls: ['https://192.168.1.20:8443'],
      caFingerprintSha256: 'AB:CD',
      lastBackupAt: null,
      lastEmailSentAt: null,
      publicExposureWarning: true,
    });
    expect(body.databaseSizeBytes).toBeGreaterThan(0);
    expect(body.lastAuditHmac).toMatch(/^[0-9a-f]{64}$/);
  });

  it('repli sans fournisseur : adresses privées uniquement', async () => {
    const { t } = await setup();
    const body = (await t.app.inject({ method: 'GET', url: `${API}/system/info` })).json();
    for (const url of body.lanUrls as string[]) {
      expect(url).toMatch(/^https:\/\/(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./);
    }
    expect(body.caFingerprintSha256).toBeNull();
    expect(body.caVerificationCode).toBeNull();
  });

  it('code de vérification des postes dérivé de l’empreinte (RT3-03)', async () => {
    const { t } = await setup();
    const fp = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase());
    setSystemInfoProvider(t.deps, { caFingerprintSha256: () => fp.join(':') });
    const body = (await t.app.inject({ method: 'GET', url: `${API}/system/info` })).json();
    expect(body.caVerificationCode).toBe(verificationCode(fp.join(':')));
    expect(body.caVerificationCode).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
  });
});

describe('GET /system/integrity', () => {
  it('base saine : ok, rien d’audité', async () => {
    const { t, adminId } = await setup();
    t.deps.withTx((tx) => {
      const lot = insertLot(tx, { productId: insertProduct(tx, { createdBy: adminId }) });
      insertMovement(tx, {
        type: 'ENTREE',
        lotId: lot,
        userId: adminId,
        quantity: 5,
        to: insertLocation(tx),
      });
    });
    const res = await t.app.inject({ method: 'GET', url: `${API}/system/integrity` });
    expect(res.json()).toEqual({
      ok: true,
      integrityCheck: ['ok'],
      foreignKeyViolations: 0,
      stockMismatches: [],
    });
    expect(t.deps.read.get('SELECT count(*) AS n FROM audit_log')).toEqual({ n: 0 });
  });

  it('écart de stock modifié hors application : signalé et audité', async () => {
    const { t, adminId } = await setup();
    t.deps.withTx((tx) => {
      const lot = insertLot(tx, { productId: insertProduct(tx, { createdBy: adminId }) });
      insertMovement(tx, {
        type: 'ENTREE',
        lotId: lot,
        userId: adminId,
        quantity: 5,
        to: insertLocation(tx),
      });
    });
    const raw = new DatabaseSync(t.testDb.path);
    raw.exec('DROP TRIGGER stock_lines_guard_upd');
    raw.exec('UPDATE stock_lines SET quantity = 99');
    raw.close();
    const body = (await t.app.inject({ method: 'GET', url: `${API}/system/integrity` })).json();
    expect(body.ok).toBe(false);
    expect(body.stockMismatches).toEqual([expect.objectContaining({ stored: 99, expected: 5 })]);
    const last = t.deps.read.get<{ action: string }>(
      'SELECT action FROM audit_log ORDER BY id DESC LIMIT 1',
    );
    expect(last?.action).toBe('INTEGRITY_MISMATCH');
  });
});
