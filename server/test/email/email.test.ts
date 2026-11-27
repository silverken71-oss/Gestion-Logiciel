import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../helpers/test-app.js';
import { insertProduct, insertUser } from '../helpers/fixtures.js';
import { backoffMs } from '../../src/modules/email/service.js';
import { buildDigest, DIGEST_MAX_LINES } from '../../src/modules/email/digest.js';
import { sanitizeSmtpError } from '../../src/modules/email/transport.js';

const PASSWORD = 'S3cret-SMTP-pass!';
const MIN = 60_000;
const DAY = 86_400_000;

const enabledSettings = {
  enabled: true,
  host: 'smtp.example.org',
  port: 465,
  security: 'tls',
  username: 'cabinet@example.org',
  password: PASSWORD,
  from: 'cabinet@example.org',
  recipients: ['docteur@example.org'],
  sendTime: '07:30',
};

interface OutboxRow {
  id: number;
  kind: string;
  status: string;
  attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  subject: string;
  body_text: string;
}

describe('e-mail', () => {
  let t: TestApp;
  let adminId: number;

  beforeEach(async () => {
    t = await createTestApp();
    adminId = t.deps.withTx((tx) => insertUser(tx, { role: 'admin' }));
    t.asUser({ userId: adminId, role: 'admin' });
  });
  afterEach(async () => {
    await t.close();
  });

  const put = (body: unknown) =>
    t.app.inject({ method: 'PUT', url: '/api/v1/settings/email', payload: body as object });
  const outbox = () => t.deps.read.all<OutboxRow>('SELECT * FROM email_outbox ORDER BY id');
  const createRupture = (name = 'Gants') =>
    t.deps.withTx((tx) => {
      insertProduct(tx, { createdBy: adminId, lowThreshold: 2, name });
      t.deps.alerts.recomputeAll(tx);
    });

  describe('réglages', () => {
    it('désactivé par défaut, sans mot de passe', async () => {
      const res = await t.app.inject({ method: 'GET', url: '/api/v1/settings/email' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        enabled: false,
        host: '',
        hasPassword: false,
        recipients: [],
        sendTime: '07:30',
        lastSentAt: null,
        lastError: null,
      });
    });

    it('réservé à l’admin (GET, PUT, test)', async () => {
      t.asUser({ userId: adminId, role: 'user' });
      expect(
        (await t.app.inject({ method: 'GET', url: '/api/v1/settings/email' })).statusCode,
      ).toBe(403);
      expect((await put(enabledSettings)).statusCode).toBe(403);
      const test = await t.app.inject({
        method: 'POST',
        url: '/api/v1/settings/email/test',
        payload: {},
      });
      expect(test.statusCode).toBe(403);
      expect(t.smtp.calls).toBe(0);
    });

    it('mot de passe chiffré (AEAD), jamais renvoyé ni journalisé', async () => {
      const res = await put(enabledSettings);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ enabled: true, hasPassword: true });
      expect(res.body).not.toContain(PASSWORD);

      const secret = t.deps.read.get<{ ciphertext: Uint8Array; nonce: Uint8Array }>(
        "SELECT ciphertext, nonce FROM secrets WHERE name = 'smtp_password'",
      )!;
      expect(Buffer.from(secret.ciphertext).toString('utf8')).not.toContain(PASSWORD);
      expect(secret.nonce.length).toBe(12);
      const settingsDump = JSON.stringify(t.deps.read.all('SELECT * FROM settings'));
      expect(settingsDump).not.toContain(PASSWORD);
      const audit = t.deps.read.all<{ action: string; data_json: string }>(
        'SELECT action, data_json FROM audit_log',
      );
      expect(audit.map((a) => a.action)).toEqual(['EMAIL_SETTINGS_UPDATED']);
      expect(audit[0]!.data_json).not.toContain(PASSWORD);
      expect(JSON.parse(audit[0]!.data_json)).toMatchObject({ smtpPasswordChanged: true });
    });

    it('password absent = inchangé, null = effacé', async () => {
      await put(enabledSettings);
      const { password: _omit, ...withoutPassword } = enabledSettings;
      expect(
        (await put({ ...withoutPassword, port: 587, security: 'starttls' })).json(),
      ).toMatchObject({
        hasPassword: true,
        port: 587,
        security: 'starttls',
      });
      expect((await put({ ...withoutPassword, password: null })).json()).toMatchObject({
        hasPassword: false,
      });
    });

    it('activation sans destinataire refusée (400) ; en-tête injecté refusé', async () => {
      expect((await put({ ...enabledSettings, recipients: [] })).statusCode).toBe(400);
      expect(
        (await put({ ...enabledSettings, from: 'a@b.fr\r\nBcc: pirate@x.org' })).statusCode,
      ).toBe(400);
      expect((await put({ ...enabledSettings, host: 'http://evil/' })).statusCode).toBe(400);
      expect((await put({ ...enabledSettings, extra: 1 })).statusCode).toBe(400);
    });
  });

  describe('envoi de test', () => {
    it('succès explicite via le transport, mot de passe déchiffré au moment de l’envoi', async () => {
      await put(enabledSettings);
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/v1/settings/email/test',
        payload: { to: 'test@example.org' },
      });
      expect(res.json()).toMatchObject({ ok: true });
      expect(t.smtp.sent).toHaveLength(1);
      expect(t.smtp.sent[0]!.message.to).toEqual(['test@example.org']);
      expect(t.smtp.sent[0]!.config).toMatchObject({
        host: 'smtp.example.org',
        password: PASSWORD,
      });
    });

    it('échec lisible sans révéler le mot de passe', async () => {
      await put(enabledSettings);
      t.smtp.failWith = Object.assign(new Error(`Invalid login: 535 ${PASSWORD} rejected`), {
        code: 'EAUTH',
      });
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/v1/settings/email/test',
        payload: {},
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().ok).toBe(false);
      expect(res.body).not.toContain(PASSWORD);
      expect(res.json().message).toMatch(/Authentification SMTP refusée/);
    });

    it('sans configuration : message explicite, aucun paquet', async () => {
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/v1/settings/email/test',
        payload: {},
      });
      expect(res.json().ok).toBe(false);
      expect(t.smtp.calls).toBe(0);
    });
  });

  describe('récapitulatif et file', () => {
    it('DÉSACTIVÉ : aucun e-mail mis en file ni envoyé (EF-73)', async () => {
      createRupture();
      expect(t.deps.email.queueDigest()).toBe('DISABLED');
      // Message déjà en file puis désactivation : abandonné sans paquet SMTP.
      await put(enabledSettings);
      expect(t.deps.email.queueDigest()).toBe('QUEUED');
      await put({ ...enabledSettings, enabled: false });
      const stats = await t.deps.email.processOutbox();
      expect(stats).toMatchObject({ sent: 0, abandoned: 1 });
      expect(t.smtp.calls).toBe(0);
      expect(outbox()[0]!.status).toBe('ABANDONNE');
    });

    it('récap uniquement s’il y a du nouveau, puis envoi et last_notified_at', async () => {
      await put(enabledSettings);
      expect(t.deps.email.queueDigest()).toBe('IGNORE'); // aucune alerte
      createRupture();
      expect(t.deps.email.queueDigest()).toBe('QUEUED');
      expect(outbox()[0]!.subject).toBe('[Mon cabinet] Stock : 1 alerte(s) dont 1 critique(s)');
      expect(await t.deps.email.processOutbox()).toMatchObject({ sent: 1, failed: 0 });
      expect(t.smtp.sent[0]!.message.to).toEqual(['docteur@example.org']);
      expect(t.smtp.sent[0]!.message.text).toContain('Gants : rupture de stock');
      expect(
        t.deps.read.get<{ n: number }>(
          'SELECT COUNT(*) AS n FROM alerts WHERE last_notified_at IS NOT NULL',
        )?.n,
      ).toBe(1);
      expect(
        t.deps.read.all<{ action: string }>(
          "SELECT action FROM audit_log WHERE action = 'EMAIL_SENT'",
        ),
      ).toHaveLength(1);

      // Lendemain (samedi) : rien de nouveau → rien.
      t.clock.advance(DAY);
      expect(t.deps.email.queueDigest()).toBe('IGNORE');
      createRupture('Masques');
      expect(t.deps.email.queueDigest()).toBe('QUEUED');
      expect(outbox()[1]!.body_text).toContain('Masques');
      expect(outbox()[1]!.body_text).not.toContain('Gants');
    });

    it('le lundi : rappel des critiques toujours actives', async () => {
      await put(enabledSettings);
      createRupture();
      t.deps.email.queueDigest();
      await t.deps.email.processOutbox();
      t.clock.set('2026-11-30T08:00:00.000Z'); // lundi
      expect(t.deps.email.queueDigest()).toBe('QUEUED');
      expect(outbox()[1]).toMatchObject({ kind: 'REMINDER' });
    });

    it('un récap plus récent remplace l’ancien encore en attente', async () => {
      await put(enabledSettings);
      createRupture();
      t.deps.email.queueDigest();
      t.clock.advance(DAY);
      createRupture('Masques');
      t.deps.email.queueDigest();
      expect(outbox().map((o) => o.status)).toEqual(['REMPLACE', 'EN_ATTENTE']);
      expect(outbox()[1]!.body_text).toContain('Gants'); // couvre aussi les anciens changements
    });

    it('sans Internet : backoff 15/30/60 min, erreur visible, puis envoi au retour du réseau', async () => {
      await put(enabledSettings);
      createRupture();
      t.deps.email.queueDigest();
      t.smtp.failWith = Object.assign(new Error('getaddrinfo ENOTFOUND smtp.example.org'), {
        code: 'EDNS',
      });

      expect(await t.deps.email.processOutbox()).toMatchObject({ failed: 1 });
      let row = outbox()[0]!;
      expect(row).toMatchObject({ status: 'EN_ATTENTE', attempts: 1 });
      expect(new Date(row.next_attempt_at).getTime() - t.clock.now().getTime()).toBe(15 * MIN);
      expect(row.last_error).toMatch(/introuvable/);

      // Pas encore dû : aucune tentative.
      const callsBefore = t.smtp.calls;
      await t.deps.email.processOutbox();
      expect(t.smtp.calls).toBe(callsBefore);

      t.clock.advance(15 * MIN);
      await t.deps.email.processOutbox();
      row = outbox()[0]!;
      expect(row.attempts).toBe(2);
      expect(new Date(row.next_attempt_at).getTime() - t.clock.now().getTime()).toBe(30 * MIN);

      const settings = await t.app.inject({ method: 'GET', url: '/api/v1/settings/email' });
      expect(settings.json().lastError).toMatch(/introuvable/);
      // Audit EMAIL_FAILED : une entrée par jour au plus.
      expect(
        t.deps.read.all("SELECT id FROM audit_log WHERE action = 'EMAIL_FAILED'"),
      ).toHaveLength(1);

      t.smtp.failWith = null;
      t.clock.advance(30 * MIN);
      expect(await t.deps.email.processOutbox()).toMatchObject({ sent: 1 });
      expect(outbox()[0]).toMatchObject({ status: 'ENVOYE', last_error: null });
      const after = await t.app.inject({ method: 'GET', url: '/api/v1/settings/email' });
      expect(after.json().lastError).toBeNull();
      expect(after.json().lastSentAt).not.toBeNull();
    });

    it('abandon après 7 jours d’échecs', async () => {
      await put(enabledSettings);
      createRupture();
      t.deps.email.queueDigest();
      t.smtp.failWith = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNECTION' });
      t.clock.advance(7 * DAY);
      expect(await t.deps.email.processOutbox()).toMatchObject({ failed: 1, abandoned: 1 });
      expect(outbox()[0]!.status).toBe('ABANDONNE');
    });
  });

  describe('contenu', () => {
    it('backoff', () => {
      expect([1, 2, 3, 4, 10].map(backoffMs)).toEqual([
        15 * MIN,
        30 * MIN,
        60 * MIN,
        60 * MIN,
        60 * MIN,
      ]);
    });

    it('HTML échappé, sujet sans CR/LF, 50 lignes maximum puis « et N autres »', () => {
      const alerts = Array.from({ length: 60 }, (_, i) => ({
        id: i + 1,
        type: 'RUPTURE' as const,
        severity: 'critical' as const,
        tierDays: null,
        details: { productName: i === 0 ? '<script>x</script>' : `P${i}` },
      }));
      const d = buildDigest({
        cabinetName: 'Cab\r\nBcc: x@y',
        alerts,
        baseUrl: 'https://cabinet.local:8443',
        lastAuditHmac: 'a'.repeat(64),
        reminder: false,
      });
      expect(d.subject).toBe('[Cab Bcc: x@y] Stock : 60 alerte(s) dont 60 critique(s)');
      expect(d.html).not.toContain('<script>');
      expect(d.html).toContain('&lt;script&gt;');
      expect(d.text.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(DIGEST_MAX_LINES);
      expect(d.text).toContain('et 10 autres');
      expect(d.text).toContain('https://cabinet.local:8443');
      expect(d.text).toContain('a'.repeat(64));
    });

    it('erreur SMTP nettoyée (secret masqué, une ligne, bornée)', () => {
      const msg = sanitizeSmtpError(new Error(`boom ${PASSWORD}\r\nline2 ${'x'.repeat(400)}`), [
        PASSWORD,
      ]);
      expect(msg).not.toContain(PASSWORD);
      expect(msg).not.toMatch(/[\r\n]/);
      expect(msg.length).toBeLessThanOrEqual(300);
    });
  });
});
