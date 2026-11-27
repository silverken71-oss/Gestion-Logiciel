import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Keystore } from '../../src/crypto/keystore.js';
import { createWithTx, type WithTx } from '../../src/db/tx.js';
import { AppError } from '../../src/errors.js';
import {
  createAuditService,
  GENESIS_HMAC,
  type AuditService,
} from '../../src/modules/audit/service.js';
import { canonicalJson } from '../../src/modules/audit/canonical-json.js';
import { createFakeClock } from '../helpers/clock.js';
import { insertUser } from '../helpers/fixtures.js';
import { createTestDb, type TestDb } from '../helpers/test-db.js';

let t: TestDb;
let withTx: WithTx;
let audit: AuditService;
const keystore = Keystore.random();

beforeEach(() => {
  t = createTestDb();
  withTx = createWithTx(t.db);
  audit = createAuditService({ keystore, clock: createFakeClock() });
});
afterEach(() => t.cleanup());

function seedEntries(n: number): void {
  const userId = withTx((tx) => insertUser(tx, { role: 'admin' }));
  for (let i = 0; i < n; i++) {
    withTx((tx) =>
      audit.record(
        tx,
        { userId, role: 'admin', sessionId: 's' },
        {
          action: 'PRODUCT_UPDATED',
          entityType: 'product',
          entityId: i,
          data: { before: { name: `a${i}` }, after: { name: `b${i}` } },
          ip: '192.168.1.10',
        },
      ),
    );
  }
}

/** Modification « hors application » : connexion brute, trigger supprimé (attaquant avec accès fichier). */
function tamper(sql: string): void {
  const raw = new DatabaseSync(t.path);
  raw.exec('DROP TRIGGER audit_no_update; DROP TRIGGER audit_no_delete;');
  raw.exec(sql);
  raw.close();
}

describe('chaîne HMAC du journal d’audit', () => {
  it('chaîne chaque entrée à la précédente', () => {
    seedEntries(3);
    const rows = t.db.prepare('SELECT id, prev_hmac, hmac FROM audit_log ORDER BY id').all() as {
      id: number;
      prev_hmac: string;
      hmac: string;
    }[];
    expect(rows[0]?.prev_hmac).toBe(GENESIS_HMAC);
    expect(rows[1]?.prev_hmac).toBe(rows[0]?.hmac);
    expect(rows[2]?.prev_hmac).toBe(rows[1]?.hmac);
    expect(audit.verify(t.db)).toEqual({ ok: true, checked: 3, lastHmac: rows[2]?.hmac });
  });

  it('journal vide : vérification OK', () => {
    expect(audit.verify(t.db)).toEqual({ ok: true, checked: 0 });
  });

  it('détecte la modification d’une entrée', () => {
    seedEntries(4);
    tamper(`UPDATE audit_log SET data_json = '{"after":{"name":"falsifié"}}' WHERE id = 2`);
    expect(audit.verify(t.db)).toMatchObject({ ok: false, firstBrokenId: 2 });
  });

  it('détecte la suppression d’une entrée au milieu', () => {
    seedEntries(4);
    tamper('DELETE FROM audit_log WHERE id = 2');
    expect(audit.verify(t.db)).toMatchObject({ ok: false, firstBrokenId: 3 });
  });

  it('détecte une chaîne recalculée sans la clé', () => {
    seedEntries(2);
    const other = createAuditService({ keystore: Keystore.random(), clock: createFakeClock() });
    expect(other.verify(t.db)).toMatchObject({ ok: false, firstBrokenId: 1 });
  });

  it('les triggers interdisent UPDATE et DELETE par l’application', () => {
    seedEntries(1);
    const code = (fn: () => unknown): string | undefined => {
      try {
        fn();
      } catch (e) {
        return e instanceof AppError ? e.code : String(e);
      }
      return undefined;
    };
    expect(code(() => withTx((tx) => tx.run("UPDATE audit_log SET action = 'X'")))).toBe(
      'IMMUTABLE',
    );
    expect(code(() => withTx((tx) => tx.run('DELETE FROM audit_log')))).toBe('IMMUTABLE');
  });

  it('l’entrée d’audit est annulée avec la transaction de l’action', () => {
    expect(() =>
      withTx((tx) => {
        audit.record(tx, null, { action: 'SETTINGS_UPDATED' });
        throw new Error('action échouée');
      }),
    ).toThrow();
    expect(t.db.prepare('SELECT count(*) AS n FROM audit_log').get()).toEqual({ n: 0 });
  });

  it('masque les champs sensibles et tronque les données trop longues', () => {
    withTx((tx) =>
      audit.record(tx, null, {
        action: 'EMAIL_SETTINGS_UPDATED',
        data: { password: 'secret!', nested: { csrfToken: 'abc' }, smtpPasswordChanged: true },
      }),
    );
    withTx((tx) =>
      audit.record(tx, null, { action: 'IMPORT_DONE', data: { big: 'x'.repeat(20000) } }),
    );
    const rows = t.db.prepare('SELECT data_json FROM audit_log ORDER BY id').all() as {
      data_json: string;
    }[];
    expect(rows[0]?.data_json).not.toContain('secret!');
    expect(rows[0]?.data_json).not.toContain('abc');
    expect(JSON.parse(rows[0]!.data_json)).toMatchObject({ smtpPasswordChanged: true });
    expect(JSON.parse(rows[1]!.data_json)).toMatchObject({ truncated: true });
    expect(audit.verify(t.db).ok).toBe(true);
  });
});

describe('JSON canonique', () => {
  it('trie les clés récursivement', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [{ f: 1, e: 2 }] } })).toBe(
      '{"a":{"c":[{"e":2,"f":1}],"d":2},"b":1}',
    );
  });
});
