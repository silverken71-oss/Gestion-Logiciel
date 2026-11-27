import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { LOG_REDACT_PATHS } from '../../src/app.js';
import { createAuthTestApp, PASSWORD } from '../auth/helpers.js';

describe('aucun secret dans les journaux techniques ni l’audit', () => {
  it('connexion, changement de mot de passe, erreur : rien de sensible journalisé', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _enc, cb) {
        lines.push(chunk.toString('utf8'));
        cb();
      },
    });
    const t = await createAuthTestApp({
      logger: { level: 'trace', stream, redact: { paths: LOG_REDACT_PATHS, censor: '[MASQUÉ]' } },
    });
    try {
      await t.createUser({ username: 'marie' });
      const s = await t.login('marie');
      await t.request({
        method: 'POST',
        url: '/api/v1/auth/password',
        session: s,
        payload: { currentPassword: PASSWORD, newPassword: 'nouveau secret tres long' },
      });
      await t.request({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: 'marie', password: 'tentative-ratee-123' },
      });
      const logs = lines.join('');
      expect(logs.length).toBeGreaterThan(0);
      const audit = JSON.stringify(t.app.deps.read.all('SELECT * FROM audit_log'));
      for (const secret of [
        PASSWORD,
        'nouveau secret tres long',
        'tentative-ratee-123',
        s.token,
        s.csrf,
      ]) {
        expect(logs).not.toContain(secret);
        expect(audit).not.toContain(secret);
      }
    } finally {
      await t.close();
    }
  });
});
