import { randomBytes, scryptSync } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readBackupHeader } from '../../src/crypto/backup-crypto.js';
import { loadMigrations, makeMigration, migrate } from '../../src/db/migrate.js';
import { createWithTx } from '../../src/db/tx.js';
import { Keystore } from '../../src/crypto/keystore.js';
import { runAutoBackup } from '../../src/jobs/auto-backup.js';
import { storeRecoveryMaterial, prepareRecoveryMaterial } from '../../src/modules/backup/keys.js';
import { preMigrationBackupHook } from '../../src/modules/backup/migration-hook.js';
import { isForbiddenSystemDir } from '../../src/modules/backup/files.js';
import { backupServiceFor } from '../../src/modules/backup/service.js';
import { insertProduct, insertUser } from '../helpers/fixtures.js';
import { appVersion } from '../../src/modules/system/version.js';
import { createTestApp, type TestApp } from '../helpers/test-app.js';
import { createTestDb } from '../helpers/test-db.js';

const API = '/api/v1';
const open: TestApp[] = [];
const dirs: string[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** Hachage au format du §3 (coût réduit pour les tests). */
function scryptHash(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, { N: 2 ** 10, r: 8, p: 1 });
  return `$scrypt$v=1$ln=10,r=8,p=1$${salt.toString('base64')}$${hash.toString('base64')}`;
}

interface Ctx {
  t: TestApp;
  adminId: number;
  userId: number;
  recoveryCode: string | null;
}

async function setup(options: { keys?: boolean; maxUploadBytes?: number } = {}): Promise<Ctx> {
  const t = await createTestApp();
  open.push(t);
  backupServiceFor(t.deps, {
    recoveryCostLog2: 10,
    ...(options.maxUploadBytes ? { maxUploadBytes: options.maxUploadBytes } : {}),
  });
  const { adminId, userId } = t.deps.withTx((tx) => {
    const a = insertUser(tx, { role: 'admin', username: 'admin' });
    tx.run('UPDATE users SET password_hash = ? WHERE id = ?', [scryptHash('Secret-Admin-1'), a]);
    return { adminId: a, userId: insertUser(tx, { role: 'user', username: 'marie' }) };
  });
  let recoveryCode: string | null = null;
  if (options.keys !== false) {
    const m = await prepareRecoveryMaterial({ costLog2: 10 });
    t.deps.withTx((tx) => storeRecoveryMaterial(tx, t.deps.keystore, m, t.clock.now(), adminId));
    recoveryCode = m.recoveryCode;
  }
  t.asUser({ userId: adminId, role: 'admin' });
  return { t, adminId, userId, recoveryCode };
}

async function createBackup(t: TestApp): Promise<string> {
  const res = await t.app.inject({ method: 'POST', url: `${API}/backups` });
  expect(res.statusCode).toBe(201);
  return res.json<{ name: string }>().name;
}

async function download(t: TestApp, name: string): Promise<Buffer> {
  const res = await t.app.inject({ method: 'GET', url: `${API}/backups/${name}` });
  expect(res.statusCode).toBe(200);
  return res.rawPayload;
}

async function upload(t: TestApp, payload: Buffer) {
  return t.app.inject({
    method: 'POST',
    url: `${API}/backups/restore/upload`,
    headers: { 'content-type': 'application/octet-stream' },
    payload,
  });
}

async function apply(t: TestApp, stagingId: string, recoveryCode: string) {
  return t.app.inject({
    method: 'POST',
    url: `${API}/backups/restore/${stagingId}/apply`,
    payload: { recoveryCode, confirm: true },
  });
}

function actions(t: TestApp): string[] {
  return t.deps.read
    .all<{ action: string }>('SELECT action FROM audit_log ORDER BY id')
    .map((r) => r.action);
}

function wrongCode(code: string): string {
  return (code.startsWith('A') ? 'B' : 'A') + code.slice(1);
}

describe('contrôle d’accès des routes WP7', () => {
  const calls: { method: 'GET' | 'POST' | 'PUT'; url: string }[] = [
    { method: 'GET', url: `${API}/backups` },
    { method: 'POST', url: `${API}/backups` },
    { method: 'GET', url: `${API}/backups/gs-20261127-080000.gsbak` },
    { method: 'GET', url: `${API}/settings/backup` },
    { method: 'GET', url: `${API}/audit` },
    { method: 'GET', url: `${API}/audit/verify` },
    { method: 'GET', url: `${API}/system/info` },
    { method: 'GET', url: `${API}/system/integrity` },
  ];

  it('anonyme → 401, utilisateur → 403', async () => {
    const { t, userId } = await setup({ keys: false });
    for (const call of calls) {
      t.asUser(null);
      expect((await t.app.inject(call)).statusCode, call.url).toBe(401);
      t.asUser({ userId, role: 'user' });
      expect((await t.app.inject(call)).statusCode, call.url).toBe(403);
    }
    t.asUser({ userId, role: 'user' });
    expect((await upload(t, Buffer.from('x'))).statusCode).toBe(403);
    expect((await apply(t, 'a'.repeat(32), 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA')).statusCode).toBe(403);
  });

  it('refuse les routes de sauvegarde sur le canal distant', async () => {
    const t = await createTestApp({ channel: 'remote' });
    open.push(t);
    const adminId = t.deps.withTx((tx) => insertUser(tx, { role: 'admin' }));
    t.asUser({ userId: adminId, role: 'admin' });
    const res = await t.app.inject({ method: 'GET', url: `${API}/backups` });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('LOCAL_ONLY');
  });
});

describe('sauvegarde manuelle', () => {
  it('crée un .gsbak chiffré, le liste, le télécharge et audite', async () => {
    const { t } = await setup();
    const name = await createBackup(t);
    expect(name).toMatch(/^gs-20261127-080000\.gsbak$/);

    const list = (await t.app.inject({ method: 'GET', url: `${API}/backups` })).json();
    expect(list).toEqual([
      expect.objectContaining({ name, location: 'local', createdAt: '2026-11-27T08:00:00.000Z' }),
    ]);

    const bytes = await download(t, name);
    expect(bytes.subarray(0, 6).toString()).toBe('GSBAK1');
    // Ni la base ni les noms d'utilisateurs en clair.
    expect(bytes.includes(Buffer.from('SQLite format 3'))).toBe(false);
    expect(bytes.includes(Buffer.from('marie'))).toBe(false);
    expect(actions(t)).toEqual(['BACKUP_CREATED', 'BACKUP_DOWNLOADED']);

    const settings = (await t.app.inject({ method: 'GET', url: `${API}/settings/backup` })).json();
    expect(settings).toMatchObject({ keep: 14, dailyTime: '02:30', externalDir: null });
    expect(settings.lastBackupAt).toBe('2026-11-27T08:00:00.000Z');
  });

  it('deux sauvegardes dans la même seconde ne se marchent pas dessus', async () => {
    const { t } = await setup();
    const a = await createBackup(t);
    const b = await createBackup(t);
    expect(a).not.toBe(b);
  });

  it('refuse sans clé de sauvegarde (installation non terminée)', async () => {
    const { t } = await setup({ keys: false });
    const res = await t.app.inject({ method: 'POST', url: `${API}/backups` });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details).toEqual({ reason: 'RECOVERY_KEY_MISSING' });
  });

  it('téléchargement : nom hors motif refusé, traversée de chemin impossible', async () => {
    const { t } = await setup();
    for (const url of [
      `${API}/backups/..%2f..%2fkeys%2fmaster.key`,
      `${API}/backups/stock.db`,
      `${API}/backups/gs-20261127-080000.gsbak.part`,
    ]) {
      expect((await t.app.inject({ method: 'GET', url })).statusCode, url).toBe(400);
    }
    const missing = await t.app.inject({
      method: 'GET',
      url: `${API}/backups/gs-20200101-000000.gsbak`,
    });
    expect(missing.statusCode).toBe(404);
  });

  it('ne met pas les sessions dans la sauvegarde', async () => {
    const { t, recoveryCode, adminId } = await setup();
    t.deps.withTx((tx) =>
      tx.run(
        `INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, last_seen_at, expires_at, ip)
         VALUES ('h1', ?, 'c', '2026-11-27T08:00:00.000Z', '2026-11-27T08:00:00.000Z', '2026-11-27T20:00:00.000Z', '127.0.0.1')`,
        [adminId],
      ),
    );
    const name = await createBackup(t);
    const svc = await import('../../src/modules/backup/restore.js');
    const out = join(t.testDb.dir, 'check');
    const verified = await svc.decryptAndVerify({
      file: join(t.testDb.dir, 'backups', name),
      outDir: out,
      recoveryCode: recoveryCode!,
    });
    const { openDatabase } = await import('../../src/db/connection.js');
    const conn = openDatabase({ path: verified.dbPath, readOnly: true });
    expect(conn.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
    conn.close();
  });
});

describe('réglages, copie externe et rotation', () => {
  function externalDir(): string {
    const d = mkdtempSync(join(tmpdir(), 'gs-ext-'));
    dirs.push(d);
    return d;
  }

  it('copie vers le dossier externe et applique la rotation des deux côtés', async () => {
    const { t } = await setup();
    const ext = externalDir();
    writeFileSync(join(ext, 'notes-perso.txt'), 'à ne jamais supprimer');
    const put = await t.app.inject({
      method: 'PUT',
      url: `${API}/settings/backup`,
      payload: { externalDir: ext, keep: 2, dailyTime: '03:15' },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ keep: 2, dailyTime: '03:15' });

    for (let i = 0; i < 3; i++) {
      await createBackup(t);
      t.clock.advance(60_000);
    }
    const local = readdirSync(join(t.testDb.dir, 'backups')).sort();
    expect(local).toEqual(['gs-20261127-080100.gsbak', 'gs-20261127-080200.gsbak']);
    expect(readdirSync(ext).sort()).toEqual([
      'gs-20261127-080100.gsbak',
      'gs-20261127-080200.gsbak',
      'notes-perso.txt',
    ]);
    const list = (await t.app.inject({ method: 'GET', url: `${API}/backups` })).json<
      { location: string }[]
    >();
    expect(list.filter((f) => f.location === 'external')).toHaveLength(2);
    const settings = (await t.app.inject({ method: 'GET', url: `${API}/settings/backup` })).json();
    expect(settings.lastExternalCopyAt).toBe('2026-11-27T08:02:00.000Z');
    expect(backupServiceFor(t.deps).externalCopyOverdue()).toBe(false);
    t.clock.advance(8 * 24 * 3600_000);
    expect(backupServiceFor(t.deps).externalCopyOverdue()).toBe(true);
    expect(actions(t)).toContain('SETTINGS_UPDATED');
  });

  it('refuse un dossier relatif, inexistant ou dans le répertoire de l’application', async () => {
    const { t } = await setup();
    const inside = join(t.testDb.dir, 'sous-dossier');
    mkdirSync(inside);
    for (const externalDir of ['relatif/dossier', join(tmpdir(), 'n-existe-pas-gs'), inside]) {
      const res = await t.app.inject({
        method: 'PUT',
        url: `${API}/settings/backup`,
        payload: { externalDir, keep: 14, dailyTime: '02:30' },
      });
      expect(res.statusCode, externalDir).toBe(400);
      expect(res.json().error.fields.externalDir).toBeTypeOf('string');
    }
    const bad = await t.app.inject({
      method: 'PUT',
      url: `${API}/settings/backup`,
      payload: { keep: 0, dailyTime: '25:00' },
    });
    expect(bad.statusCode).toBe(400);
  });
});

describe('RT-04 : dossier de copie externe restreint et audité', () => {
  function tmp(): string {
    const d = mkdtempSync(join(tmpdir(), 'gs-ext-'));
    dirs.push(d);
    return d;
  }
  /** Dossier temporaire désigné par son chemin réel (macOS : /private/var…, Windows : noms longs). */
  function realTmp(): string {
    return realpathSync.native(tmp());
  }
  async function put(t: TestApp, externalDir: string) {
    return t.app.inject({
      method: 'PUT',
      url: `${API}/settings/backup`,
      payload: { externalDir, keep: 14, dailyTime: '02:30' },
    });
  }
  function lastFailure(t: TestApp): Record<string, unknown> | null {
    const row = t.deps.read.get<{ data_json: string }>(
      "SELECT data_json FROM audit_log WHERE action = 'BACKUP_FAILED' ORDER BY id DESC LIMIT 1",
    );
    return row ? (JSON.parse(row.data_json) as Record<string, unknown>) : null;
  }

  const posixOnly = process.platform === 'win32' ? it.skip : it;

  /** Crée un lien vers un dossier ; `false` si le système le refuse (Windows sans privilège). */
  function tryLink(target: string, link: string): boolean {
    try {
      symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
      return true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) return false;
      throw err;
    }
  }

  it('refuse un lien symbolique (dossier ou parent) et audite le refus', async (ctx) => {
    const { t } = await setup();
    const real = realTmp();
    const holder = realTmp();
    const link = join(holder, 'lien');
    if (!tryLink(real, link)) ctx.skip();
    mkdirSync(join(real, 'sous'));
    for (const target of [link, join(link, 'sous')]) {
      const res = await put(t, target);
      expect(res.statusCode, target).toBe(400);
      expect(res.json().error.fields.externalDir).toMatch(/symbolique/);
      expect(lastFailure(t)).toMatchObject({
        stage: 'settings',
        error: 'EXTERNAL_DIR_REJECTED',
        reason: 'SYMLINK',
        externalDir: target,
      });
    }
  });

  it('régression RT-04 : un lien vers un dossier interdit est refusé', async (ctx) => {
    const { t } = await setup();
    const holder = realTmp();
    const cases: [string, string][] = [
      [join(holder, 'vers-donnees'), t.testDb.dir],
      [
        join(holder, 'vers-systeme'),
        process.platform === 'win32' ? (process.env.SystemRoot ?? 'C:\\Windows') : '/etc',
      ],
    ];
    for (const [link, target] of cases) {
      if (!tryLink(target, link)) ctx.skip();
      const res = await put(t, link);
      expect(res.statusCode, link).toBe(400);
      expect(['SYMLINK', 'SYSTEM_DIR', 'DATA_DIR']).toContain(lastFailure(t)?.reason);
    }
  });

  it('accepte le chemin temporaire du système tel que saisi et enregistre le chemin réel', async () => {
    const { t } = await setup();
    const ext = tmp();
    const res = await put(t, ext);
    expect(res.statusCode).toBe(200);
    expect(res.json().externalDir).toBe(realpathSync.native(ext));
  });

  posixOnly('refuse les dossiers système, même inscriptibles', async () => {
    const { t } = await setup();
    for (const target of ['/', '/etc', '/usr/share', '/var/lib', '/tmp', '/home']) {
      const res = await put(t, target);
      expect(res.statusCode, target).toBe(400);
      expect(lastFailure(t)?.reason, target).toBe('SYSTEM_DIR');
    }
  });

  it('refuse un chemin non normalisé et un parent du répertoire de données', async () => {
    const { t } = await setup();
    const ext = tmp();
    mkdirSync(join(ext, 'a'));
    expect((await put(t, join(ext, 'a') + '/../a')).statusCode).toBe(400);
    expect(lastFailure(t)?.reason).toBe('NOT_NORMALIZED');
    // Parent du répertoire de données : la rotation y côtoierait les données de l'application.
    expect((await put(t, join(t.testDb.dir, '..'))).statusCode).toBe(400);
    const parent = realpathSync(join(t.testDb.dir, '..'));
    const res = await put(t, parent);
    expect(res.statusCode).toBe(400);
    expect(['DATA_DIR', 'SYSTEM_DIR']).toContain(lastFailure(t)?.reason);
  });

  it('liste des dossiers système interdits (POSIX et Windows)', () => {
    const env = { SystemDrive: 'C:', SystemRoot: 'C:\\Windows' };
    expect(isForbiddenSystemDir('C:\\Windows\\Temp', 'win32', env)).toBe(true);
    expect(isForbiddenSystemDir('c:\\program files\\x', 'win32', env)).toBe(true);
    expect(isForbiddenSystemDir('C:\\', 'win32', env)).toBe(true);
    expect(isForbiddenSystemDir('E:\\', 'win32', env)).toBe(false);
    expect(isForbiddenSystemDir('C:\\Users\\cabinet\\Sauvegardes', 'win32', env)).toBe(false);
    expect(isForbiddenSystemDir('/etc/cron.d', 'linux')).toBe(true);
    expect(isForbiddenSystemDir('/media/usb', 'linux')).toBe(false);
    expect(isForbiddenSystemDir('/media', 'linux')).toBe(true);
  });

  it('dossier remplacé par un lien après configuration : copie refusée et auditée', async (ctx) => {
    const { t } = await setup();
    const ext = realTmp();
    expect((await put(t, ext)).statusCode).toBe(200);
    const elsewhere = realTmp();
    rmSync(ext, { recursive: true });
    if (!tryLink(elsewhere, ext)) ctx.skip();
    await createBackup(t);
    expect(readdirSync(elsewhere)).toEqual([]);
    expect(lastFailure(t)).toMatchObject({ stage: 'external', error: 'UNSAFE_DIR:SYMLINK' });
    const list = (await t.app.inject({ method: 'GET', url: `${API}/backups` })).json<
      { location: string }[]
    >();
    expect(list.filter((f) => f.location === 'external')).toHaveLength(0);
  });
});

describe('restauration', () => {
  it('restaure sur une base vierge d’un autre poste avec le seul code', async () => {
    // Poste A : données + sauvegarde.
    const a = await setup();
    a.t.deps.withTx((tx) => insertProduct(tx, { name: 'Amoxicilline 1 g', createdBy: a.adminId }));
    const bytes = await download(a.t, await createBackup(a.t));
    const masterA = a.t.deps.keystore.exportMasterKey();

    // Poste B : installation neuve, autre clé maîtresse, aucune clé de sauvegarde.
    const b = await setup({ keys: false });
    expect(b.t.deps.read.get('SELECT count(*) AS n FROM products')).toEqual({ n: 0 });
    const staged = await upload(b.t, bytes);
    expect(staged.statusCode).toBe(200);
    const body = staged.json();
    expect(body).toMatchObject({ createdAt: '2026-11-27T08:00:00.000Z', appVersion: appVersion() });
    expect(body.cabinetName).toBe('Mon cabinet');

    const res = await apply(b.t, body.stagingId, a.recoveryCode!.toLowerCase());
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ ok: true });

    // Données restaurées, clé maîtresse installée, chaîne d'audit intègre.
    expect(b.t.deps.read.get<{ name: string }>('SELECT name FROM products')?.name).toBe(
      'Amoxicilline 1 g',
    );
    expect(b.t.deps.keystore.exportMasterKey().equals(masterA)).toBe(true);
    expect(readFileSync(join(b.t.testDb.dir, 'keys', 'master.key')).equals(masterA)).toBe(true);
    expect(b.t.deps.audit.verify(b.t.deps.db).ok).toBe(true);
    expect(actions(b.t).slice(-1)).toEqual(['BACKUP_RESTORED']);
    expect(b.t.deps.read.get('SELECT count(*) AS n FROM sessions')).toEqual({ n: 0 });
    // Transit nettoyé.
    expect(readdirSync(join(b.t.testDb.dir, 'tmp'))).toEqual([]);

    // L'appli continue de fonctionner (nouvelle sauvegarde avec les clés restaurées).
    const verify = await b.t.app.inject({ method: 'GET', url: `${API}/audit/verify` });
    expect(verify.json().ok).toBe(true);
    b.t.clock.advance(1000);
    await createBackup(b.t);
  });

  it('fait une sauvegarde préalable de l’état courant avant de remplacer', async () => {
    const a = await setup();
    const name = await createBackup(a.t);
    const bytes = await download(a.t, name);
    a.t.deps.withTx((tx) => insertProduct(tx, { name: 'Ajouté après', createdBy: a.adminId }));
    a.t.clock.advance(5000);
    const staged = (await upload(a.t, bytes)).json();
    expect((await apply(a.t, staged.stagingId, a.recoveryCode!)).statusCode).toBe(200);
    expect(a.t.deps.read.get('SELECT count(*) AS n FROM products')).toEqual({ n: 0 });
    const files = readdirSync(join(a.t.testDb.dir, 'backups'));
    expect(files).toContain('gs-20261127-080005-pre.gsbak');
    const restored = a.t.deps.read.get<{ data_json: string }>(
      "SELECT data_json FROM audit_log WHERE action = 'BACKUP_RESTORED'",
    )!;
    expect(JSON.parse(restored.data_json).preRestoreBackup).toBe('gs-20261127-080005-pre.gsbak');
  });

  it('mauvais code : refusé, base courante intacte, transit détruit après 5 essais', async () => {
    const a = await setup();
    const bytes = await download(a.t, await createBackup(a.t));
    a.t.deps.withTx((tx) => insertProduct(tx, { name: 'Conservé', createdBy: a.adminId }));
    const { stagingId } = (await upload(a.t, bytes)).json();
    for (let i = 0; i < 5; i++) {
      const res = await apply(a.t, stagingId, wrongCode(a.recoveryCode!));
      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe('RECOVERY_CODE_INVALID');
    }
    expect((await apply(a.t, stagingId, a.recoveryCode!)).statusCode).toBe(404);
    expect(a.t.deps.read.get('SELECT count(*) AS n FROM products')).toEqual({ n: 1 });
    expect(actions(a.t).filter((x) => x === 'BACKUP_FAILED')).toHaveLength(5);
    // Le code n'est jamais consigné.
    const dump = JSON.stringify(a.t.deps.read.all('SELECT data_json FROM audit_log'));
    expect(dump).not.toContain(a.recoveryCode!.slice(0, 5) + '-');
  });

  it('altération détectée : aucune modification de la base courante', async () => {
    const a = await setup();
    const bytes = await download(a.t, await createBackup(a.t));
    a.t.deps.withTx((tx) => insertProduct(tx, { name: 'Conservé', createdBy: a.adminId }));
    const tampered = Buffer.from(bytes);
    tampered[tampered.length - 200]! ^= 0xff;
    const { stagingId } = (await upload(a.t, tampered)).json();
    const res = await apply(a.t, stagingId, a.recoveryCode!);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('BACKUP_INVALID');
    expect(res.json().error.details).toEqual({ reason: 'TAMPERED' });
    expect(a.t.deps.read.get('SELECT count(*) AS n FROM products')).toEqual({ n: 1 });
    expect(readdirSync(join(a.t.testDb.dir, 'backups'))).toHaveLength(1);
  });

  it('refuse une sauvegarde dont la chaîne d’audit a été altérée', async () => {
    // Sauvegarde « forgée » par quelqu'un qui détient la clé publique et la clé enveloppée
    // mais modifie le journal : la chaîne HMAC (clé maîtresse) le trahit.
    const a = await setup();
    a.t.deps.withTx((tx) =>
      a.t.deps.audit.record(tx, null, { action: 'SYSTEM_STARTED', data: { v: 1 } }),
    );
    const { DatabaseSync } = await import('node:sqlite');
    const raw = new DatabaseSync(a.t.testDb.path);
    // Le trigger est recréé à l'identique : seul le contenu du journal diffère (schéma canonique).
    const trigger = raw
      .prepare("SELECT sql FROM sqlite_schema WHERE name = 'audit_no_update'")
      .get() as { sql: string };
    raw.exec('DROP TRIGGER audit_no_update');
    raw.exec(`UPDATE audit_log SET data_json = '{"v":2}' WHERE action = 'SYSTEM_STARTED'`);
    raw.exec(trigger.sql);
    raw.close();
    // `create` consigne `auditOk:false` : une telle sauvegarde reste restaurable (rupture connue).
    // On forge donc un manifest « sain » en écrivant directement le fichier.
    const { writeBackupFile } = await import('../../src/modules/backup/writer.js');
    const { loadBackupKeys } = await import('../../src/modules/backup/keys.js');
    const written = writeBackupFile({
      db: a.t.deps.db,
      keystore: a.t.deps.keystore,
      dataDir: a.t.testDb.dir,
      keys: loadBackupKeys(a.t.deps.read, a.t.deps.keystore)!,
      now: a.t.clock.now(),
      reason: 'manual',
      appVersion: '0.1.0',
      cabinetName: 'X',
      audit: { ok: true, checked: 1 },
    });
    const { stagingId } = (await upload(a.t, readFileSync(written.path))).json();
    const res = await apply(a.t, stagingId, a.recoveryCode!);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.details).toEqual({ reason: 'AUDIT_CHAIN' });
  });

  /**
   * RT-01 : sauvegarde forgée par un administrateur qui détient le code de récupération (il peut
   * réécrire la base puis la rechiffrer avec les clés de l'installation). Le schéma doit être
   * identique au schéma canonique des migrations connues.
   */
  async function forgeBackup(ctx: Ctx, sqls: string[], audit = { ok: true, checked: 1 }) {
    const { DatabaseSync } = await import('node:sqlite');
    const raw = new DatabaseSync(ctx.t.testDb.path);
    for (const sql of sqls) raw.exec(sql);
    raw.close();
    const { writeBackupFile } = await import('../../src/modules/backup/writer.js');
    const { loadBackupKeys } = await import('../../src/modules/backup/keys.js');
    return writeBackupFile({
      db: ctx.t.deps.db,
      keystore: ctx.t.deps.keystore,
      dataDir: ctx.t.testDb.dir,
      keys: loadBackupKeys(ctx.t.deps.read, ctx.t.deps.keystore)!,
      now: ctx.t.clock.now(),
      reason: 'manual',
      appVersion: '0.1.0',
      cabinetName: 'X',
      audit,
    });
  }

  it.each([
    [
      'trigger piégé ajouté',
      [
        `CREATE TRIGGER evil AFTER INSERT ON movements BEGIN
           UPDATE settings SET value_json = '"pirate"' WHERE key = 'cabinetName'; END`,
      ],
      'SCHEMA_MISMATCH',
    ],
    [
      'trigger d’immuabilité neutralisé',
      [
        'DROP TRIGGER audit_no_update',
        'CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT 1; END',
      ],
      'SCHEMA_MISMATCH',
    ],
    ['trigger supprimé', ['DROP TRIGGER movements_no_delete'], 'SCHEMA_MISMATCH'],
    ['vue ajoutée', ['CREATE VIEW v_users AS SELECT id FROM users'], 'SCHEMA_MISMATCH'],
    ['table ajoutée', ['CREATE TABLE extra (x INTEGER)'], 'SCHEMA_MISMATCH'],
    ['index ajouté', ['CREATE INDEX evil_idx ON products (name)'], 'SCHEMA_MISMATCH'],
    [
      'schema_migrations forgée',
      ["INSERT INTO schema_migrations VALUES (0, 'x', '00', '2026-01-01')"],
      'SCHEMA_MIGRATIONS',
    ],
  ])('RT-01 : refuse une base au schéma non canonique (%s)', async (_label, sqls, reason) => {
    const a = await setup();
    a.t.deps.withTx((tx) => insertProduct(tx, { name: 'Conservé', createdBy: a.adminId }));
    const written = await forgeBackup(a, sqls);
    const { stagingId } = (await upload(a.t, readFileSync(written.path))).json();
    // Base courante remise d'aplomb (le forgeage a touché le fichier courant) : on vérifie qu'elle
    // n'est pas remplacée.
    const before = a.t.deps.read.get('SELECT count(*) AS n FROM products');
    const res = await apply(a.t, stagingId, a.recoveryCode!);
    expect(res.statusCode, res.body).toBe(422);
    expect(res.json().error).toMatchObject({ code: 'BACKUP_INVALID', details: { reason } });
    expect(a.t.deps.read.get('SELECT count(*) AS n FROM products')).toEqual(before);
    const failure = a.t.deps.read.get<{ data_json: string }>(
      "SELECT data_json FROM audit_log WHERE action = 'BACKUP_FAILED' ORDER BY id DESC LIMIT 1",
    )!;
    expect(JSON.parse(failure.data_json)).toMatchObject({ stage: 'restore', reason });
  });

  it('RT-01 : rupture d’audit déclarée → restauration signalée et auditée dans la nouvelle base', async () => {
    const a = await setup();
    a.t.deps.withTx((tx) =>
      a.t.deps.audit.record(tx, null, { action: 'SYSTEM_STARTED', data: { v: 1 } }),
    );
    const { DatabaseSync } = await import('node:sqlite');
    const probe = new DatabaseSync(a.t.testDb.path);
    const trigger = probe
      .prepare("SELECT sql FROM sqlite_schema WHERE name = 'audit_no_update'")
      .get() as { sql: string };
    probe.close();
    const written = await forgeBackup(
      a,
      [
        'DROP TRIGGER audit_no_update',
        `UPDATE audit_log SET data_json = '{"v":2}' WHERE action = 'SYSTEM_STARTED'`,
        trigger.sql,
      ],
      { ok: false, checked: 1 },
    );
    const bytes = readFileSync(written.path);
    const { stagingId } = (await upload(a.t, bytes)).json();
    const res = await apply(a.t, stagingId, a.recoveryCode!);
    expect(res.statusCode, res.body).toBe(200);
    const rows = a.t.deps.read.all<{ action: string; data_json: string }>(
      'SELECT action, data_json FROM audit_log ORDER BY id DESC LIMIT 2',
    );
    expect(rows.map((r) => r.action)).toEqual(['BACKUP_RESTORED', 'AUDIT_VERIFIED']);
    expect(JSON.parse(rows[1]!.data_json)).toMatchObject({ ok: false, context: 'restore' });
    expect(JSON.parse(rows[0]!.data_json)).toMatchObject({ auditOk: false });
  });

  it('RT-01 : la restauration consigne empreinte de la sauvegarde, du schéma et auteur', async () => {
    const a = await setup();
    const bytes = await download(a.t, await createBackup(a.t));
    const head = a.t.deps.audit.lastHmac(a.t.deps.read);
    const { stagingId } = (await upload(a.t, bytes)).json();
    expect((await apply(a.t, stagingId, a.recoveryCode!)).statusCode).toBe(200);
    const row = a.t.deps.read.get<{ data_json: string; user_id: number | null }>(
      "SELECT data_json, user_id FROM audit_log WHERE action = 'BACKUP_RESTORED'",
    )!;
    const data = JSON.parse(row.data_json);
    const { createHash } = await import('node:crypto');
    expect(data.backupSha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(data.schemaFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(data.dbSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(data.auditOk).toBe(true);
    expect(data.previousAuditHead).toBe(head);
    expect(data.restoredBy).toMatchObject({ userId: a.adminId, username: 'admin' });
    expect(row.user_id).toBe(a.adminId);
  });

  it('téléversement : fichier non .gsbak refusé, taille bornée (413), transit inconnu 404', async () => {
    const a = await setup({ maxUploadBytes: 4096 });
    const junk = await upload(a.t, Buffer.from('PK\x03\x04 pas une sauvegarde'));
    expect(junk.statusCode).toBe(422);
    expect(junk.json().error.code).toBe('BACKUP_INVALID');
    const big = await upload(a.t, randomBytes(10_000));
    expect(big.statusCode).toBe(413);
    expect(readdirSync(join(a.t.testDb.dir, 'tmp'))).toEqual([]);
    const unknown = await apply(a.t, 'Z'.repeat(32), a.recoveryCode!);
    expect(unknown.statusCode).toBe(404);
    const json = await a.t.app.inject({
      method: 'POST',
      url: `${API}/backups/restore/upload`,
      payload: { not: 'binary' },
    });
    expect(json.statusCode).toBe(415);
  });

  it('supprime les zones de transit de plus d’une heure', async () => {
    const a = await setup();
    const bytes = await download(a.t, await createBackup(a.t));
    const { stagingId } = (await upload(a.t, bytes)).json();
    a.t.clock.advance(61 * 60_000);
    expect(backupServiceFor(a.t.deps).cleanupStaging()).toBe(1);
    expect((await apply(a.t, stagingId, a.recoveryCode!)).statusCode).toBe(404);
  });
});

describe('rotation du code de récupération', () => {
  it('exige le mot de passe, génère une nouvelle paire ; anciennes sauvegardes → ancien code', async () => {
    const a = await setup();
    const oldBackup = await download(a.t, await createBackup(a.t));

    const bad = await a.t.app.inject({
      method: 'POST',
      url: `${API}/backups/recovery-code/rotate`,
      payload: { currentPassword: 'mauvais-mot-de-passe' },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.fields.currentPassword).toBeTypeOf('string');

    const ok = await a.t.app.inject({
      method: 'POST',
      url: `${API}/backups/recovery-code/rotate`,
      payload: { currentPassword: 'Secret-Admin-1' },
    });
    expect(ok.statusCode).toBe(200);
    const newCode = ok.json<{ recoveryCode: string }>().recoveryCode;
    expect(newCode).not.toBe(a.recoveryCode);
    expect(actions(a.t)).toContain('RECOVERY_CODE_ROTATED');
    expect(JSON.stringify(a.t.deps.read.all('SELECT data_json FROM audit_log'))).not.toContain(
      newCode,
    );

    a.t.clock.advance(1000);
    const newBackup = await download(a.t, await createBackup(a.t));
    let staged = (await upload(a.t, newBackup)).json();
    expect((await apply(a.t, staged.stagingId, a.recoveryCode!)).statusCode).toBe(422);
    expect((await apply(a.t, staged.stagingId, newCode)).statusCode).toBe(200);

    a.t.clock.advance(1000);
    staged = (await upload(a.t, oldBackup)).json();
    expect((await apply(a.t, staged.stagingId, a.recoveryCode!)).statusCode).toBe(200);
  });
});

describe('sauvegarde automatique quotidienne', () => {
  it('s’exécute une fois par jour local après l’heure prévue', async () => {
    const { t } = await setup();
    t.clock.set('2026-11-27T00:30:00.000Z'); // 01:30 à Paris
    expect(runAutoBackup(t.deps).status).toBe('NOT_DUE');
    t.clock.set('2026-11-27T02:00:00.000Z'); // 03:00 à Paris
    const r = runAutoBackup(t.deps);
    expect(r).toEqual({ status: 'OK', name: 'gs-20261127-020000-auto.gsbak' });
    t.clock.advance(3600_000);
    expect(runAutoBackup(t.deps).status).toBe('NOT_DUE');
    expect(
      t.deps.read.get("SELECT status, attempts FROM job_runs WHERE job = 'auto-backup'"),
    ).toEqual({ status: 'OK', attempts: 1 });
  });

  it('ignorée tant que l’installation n’a pas de clé', async () => {
    const { t } = await setup({ keys: false });
    t.clock.set('2026-11-27T10:00:00.000Z');
    expect(runAutoBackup(t.deps).status).toBe('IGNORE');
    expect(runAutoBackup(t.deps).status).toBe('NOT_DUE');
  });
});

describe('sauvegarde avant migration (hook beforeApply)', () => {
  it('écrit une sauvegarde -migr restaurable avant d’appliquer une nouvelle migration', async () => {
    const testDb = createTestDb();
    dirs.push(testDb.dir);
    const keystore = Keystore.random();
    const m = await prepareRecoveryMaterial({ costLog2: 10 });
    createWithTx(testDb.db)((tx) => storeRecoveryMaterial(tx, keystore, m, new Date(), null));
    const names: string[] = [];
    const next = makeMigration(
      loadMigrations().length + 1,
      'test_ajout',
      'CREATE TABLE t_test (x INTEGER);',
    );
    migrate(testDb.db, [...loadMigrations(), next], {
      beforeApply: preMigrationBackupHook({
        db: testDb.db,
        keystore,
        dataDir: testDb.dir,
        onBackup: (n) => names.push(n),
      }),
    });
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/-migr\.gsbak$/);
    const file = join(testDb.dir, 'backups', names[0]!);
    expect(readBackupHeader(file).header.schemaVersion).toBe(loadMigrations().length);
    const { decryptAndVerify } = await import('../../src/modules/backup/restore.js');
    const verified = await decryptAndVerify({
      file,
      outDir: join(testDb.dir, 'x'),
      recoveryCode: m.recoveryCode,
    });
    expect(verified.manifest.reason).toBe('pre-migration');
    testDb.db.close();
  });

  it('ne fait rien sur une base vierge', () => {
    const testDb = createTestDb({ migrated: false });
    dirs.push(testDb.dir);
    const skipped: string[] = [];
    migrate(testDb.db, loadMigrations(), {
      beforeApply: preMigrationBackupHook({
        db: testDb.db,
        keystore: Keystore.random(),
        dataDir: testDb.dir,
        onSkip: (r) => skipped.push(r),
      }),
    });
    expect(skipped).toEqual(['EMPTY_DATABASE']);
    expect(existsSync(join(testDb.dir, 'backups'))).toBe(false);
    testDb.db.close();
  });
});
