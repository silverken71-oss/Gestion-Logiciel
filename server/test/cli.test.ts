import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultDataDir, parseArgs, runCli, temporaryPassword, DB_FILE } from '../src/cli.js';
import { openDatabase } from '../src/db/connection.js';
import { migrate } from '../src/db/migrate.js';
import { createReader, createWithTx } from '../src/db/tx.js';
import { loadOrCreateKeystore } from '../src/crypto/keystore.js';
import { PasswordHasher } from '../src/crypto/password.js';
import { createAuditService } from '../src/modules/audit/service.js';
import { SETUP_TOKEN_FILE } from '../src/modules/setup/setup-token.js';
import { insertUser } from './helpers/fixtures.js';

let dir: string;
let out: string;
let err: string;
const io = () => ({
  stdout: { write: (s: string) => (out += s) },
  stderr: { write: (s: string) => (err += s) },
  env: {},
  password: { params: { ln: 10, r: 8, p: 1 } },
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gs-cli-'));
  out = '';
  err = '';
  const db = openDatabase({ path: join(dir, DB_FILE) });
  migrate(db);
  db.close();
  loadOrCreateKeystore(dir);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function withDb<T>(fn: (db: ReturnType<typeof openDatabase>) => T): T {
  const db = openDatabase({ path: join(dir, DB_FILE) });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

describe('CLI', () => {
  it('analyse des arguments et dossier par défaut', () => {
    expect(parseArgs(['reset-admin', 'bob', '--data-dir', '/x'])).toEqual({
      command: 'reset-admin',
      positional: ['bob'],
      dataDir: '/x',
    });
    expect(parseArgs(['--data-dir=/y', 'print-setup-token']).dataDir).toBe('/y');
    expect(defaultDataDir('linux', {})).toBe('/var/lib/gestion-stock');
    expect(defaultDataDir('darwin', {})).toBe('/Library/Application Support/GestionStock');
    expect(defaultDataDir('win32', { ProgramData: 'D:\\PD' })).toContain('GestionStock');
    expect(temporaryPassword()).toMatch(/^[A-Z2-7]{5}(-[A-Z2-7]{5}){3}$/);
  });

  it('print-setup-token crée puis réaffiche le même jeton', async () => {
    expect(await runCli(['print-setup-token', '--data-dir', dir], io())).toBe(0);
    const token = /: ([A-Z2-7]{26})/.exec(out)![1];
    expect(existsSync(join(dir, SETUP_TOKEN_FILE))).toBe(true);
    out = '';
    await runCli(['print-setup-token', '--data-dir', dir], io());
    expect(out).toContain(token);
  });

  it('print-setup-token refuse une fois l’installation faite', async () => {
    withDb((db) => createWithTx(db)((tx) => insertUser(tx, { username: 'admin', role: 'admin' })));
    expect(await runCli(['print-setup-token', '--data-dir', dir], io())).toBe(1);
    expect(err).toContain('déjà faite');
  });

  it('reset-admin : mot de passe temporaire, compte réactivé et déverrouillé, sessions révoquées, audité', async () => {
    const id = withDb((db) =>
      createWithTx(db)((tx) => {
        const uid = insertUser(tx, { username: 'docteur', role: 'admin' });
        tx.run(
          "UPDATE users SET is_active = 0, failed_logins = 9, locked_until = '2099-01-01T00:00:00.000Z' WHERE id = ?",
          [uid],
        );
        tx.run(
          `INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, last_seen_at, expires_at, ip)
           VALUES ('h', ?, 'c', 'x', 'x', 'x', '127.0.0.1')`,
          [uid],
        );
        return uid;
      }),
    );
    expect(await runCli(['reset-admin', 'DOCTEUR', '--data-dir', dir], io())).toBe(0);
    const pw = /: ([A-Z2-7-]{23})\n/.exec(out)![1]!;
    const storedHash = withDb((db) => {
      const r = createReader(db);
      const u = r.get<{
        password_hash: string;
        must_change_password: number;
        is_active: number;
        failed_logins: number;
        locked_until: string | null;
      }>(
        'SELECT password_hash, must_change_password, is_active, failed_logins, locked_until FROM users WHERE id = ?',
        [id],
      )!;
      expect(u).toMatchObject({
        must_change_password: 1,
        is_active: 1,
        failed_logins: 0,
        locked_until: null,
      });
      expect(r.get<{ n: number }>('SELECT count(*) AS n FROM sessions')!.n).toBe(0);
      const audit = r.get<{ action: string; data_json: string }>(
        'SELECT action, data_json FROM audit_log',
      )!;
      expect(audit.action).toBe('USER_PASSWORD_RESET');
      expect(audit.data_json).not.toContain(pw);
      const { keystore } = loadOrCreateKeystore(dir);
      expect(createAuditService({ keystore, clock: { now: () => new Date() } }).verify(db).ok).toBe(
        true,
      );
      return u.password_hash;
    });
    const check = await new PasswordHasher({ params: { ln: 10, r: 8, p: 1 } }).verify(
      pw,
      storedHash,
    );
    expect(check.ok).toBe(true);
  });

  it('reset-admin refuse un compte non admin, inconnu, ou un dossier invalide', async () => {
    withDb((db) =>
      createWithTx(db)((tx) => insertUser(tx, { username: 'secretaire', role: 'user' })),
    );
    expect(await runCli(['reset-admin', 'secretaire', '--data-dir', dir], io())).toBe(1);
    expect(await runCli(['reset-admin', 'personne', '--data-dir', dir], io())).toBe(1);
    expect(await runCli(['reset-admin', '--data-dir', dir], io())).toBe(2);
    expect(await runCli(['reset-admin', 'x', '--data-dir', join(dir, 'absent')], io())).toBe(1);
    expect(await runCli(['inconnue'], io())).toBe(2);
    expect(err).toContain('Usage');
  });
});
