import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditActions,
  createAuthTestApp,
  PASSWORD,
  type AuthTestApp,
  type Client,
} from './helpers.js';

let t: AuthTestApp;
let admin: Client;
let adminId: number;
beforeEach(async () => {
  t = await createAuthTestApp();
  adminId = await t.createUser({ username: 'admin', role: 'admin' });
  admin = await t.login('admin');
});
afterEach(async () => {
  await t.close();
});

const call = (
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  payload?: Record<string, unknown>,
  session: Client = admin,
) => t.request({ method, url: `/api/v1${url}`, session, ...(payload ? { payload: payload } : {}) });

function sessions(userId: number): number {
  return t.app.deps.read.get<{ n: number }>(
    'SELECT count(*) AS n FROM sessions WHERE user_id = ?',
    [userId],
  )!.n;
}

describe('gestion des utilisateurs (admin)', () => {
  it('crée un compte avec mot de passe temporaire à changer', async () => {
    const res = await call('POST', '/users', {
      username: 'secretaire',
      displayName: 'Sophie',
      role: 'user',
      temporaryPassword: 'temporaire du jour',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      username: 'secretaire',
      mustChangePassword: true,
      isActive: true,
    });
    expect(JSON.stringify(res.json())).not.toMatch(/scrypt|hash|failed/);
    t.clock.advance(7000);
    const s = await t.login('secretaire', 'temporaire du jour');
    expect((await call('GET', '/auth/me', undefined, s)).json().user.mustChangePassword).toBe(true);
    const audit = auditActions(t).find((a) => a.action === 'USER_CREATED')!;
    expect(audit.data_json).not.toContain('temporaire du jour');
  });

  it('refuse un identifiant déjà pris (insensible à la casse) et un mot de passe faible', async () => {
    expect(
      (
        await call('POST', '/users', {
          username: 'ADMIN',
          displayName: 'x',
          role: 'user',
          temporaryPassword: 'temporaire du jour',
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await call('POST', '/users', {
          username: 'paul',
          displayName: 'x',
          role: 'user',
          temporaryPassword: 'paul paul paul',
        })
      ).statusCode,
    ).toBe(422);
  });

  it('liste sans données d’authentification', async () => {
    const res = await call('GET', '/users');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveLength(1);
    expect(Object.keys(res.json()[0]).sort()).toEqual(
      [
        'createdAt',
        'displayName',
        'id',
        'isActive',
        'isAnonymized',
        'lastLoginAt',
        'lockedUntil',
        'mustChangePassword',
        'role',
        'username',
      ].sort(),
    );
  });

  it('dernier admin actif : ni rétrogradé, ni désactivé, ni anonymisé', async () => {
    expect((await call('PATCH', `/users/${adminId}`, { role: 'user' })).json().error.code).toBe(
      'LAST_ADMIN',
    );
    expect((await call('PATCH', `/users/${adminId}`, { isActive: false })).statusCode).toBe(409);
    const other = await t.createUser({ username: 'admin2', role: 'admin' });
    expect((await call('PATCH', `/users/${other}`, { role: 'user' })).statusCode).toBe(200);
    expect((await call('POST', `/users/${other}/anonymize`, { confirm: true })).statusCode).toBe(
      204,
    );
  });

  it('changement de rôle et désactivation révoquent les sessions', async () => {
    const id = await t.createUser({ username: 'paul' });
    t.clock.advance(7000);
    const paul = await t.login('paul');
    expect(sessions(id)).toBe(1);
    const res = await call('PATCH', `/users/${id}`, { role: 'admin', displayName: 'Paul D.' });
    expect(res.json()).toMatchObject({ role: 'admin', displayName: 'Paul D.' });
    expect(sessions(id)).toBe(0);
    expect((await call('GET', '/auth/me', undefined, paul)).statusCode).toBe(401);
    const audit = JSON.parse(auditActions(t).find((a) => a.action === 'USER_UPDATED')!.data_json);
    expect(audit.changes.role).toEqual({ before: 'user', after: 'admin' });

    t.clock.advance(7000);
    await t.login('paul');
    await call('PATCH', `/users/${id}`, { isActive: false });
    expect(sessions(id)).toBe(0);
    t.clock.advance(7000);
    expect(
      (
        await t.request({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'paul', password: PASSWORD },
        })
      ).statusCode,
    ).toBe(401);
  });

  it('réinitialisation : mot de passe temporaire, sessions révoquées, verrou levé', async () => {
    const id = await t.createUser({ username: 'paul' });
    await t.login('paul');
    t.app.deps.withTx((tx) =>
      tx.run(
        "UPDATE users SET failed_logins = 7, locked_until = '2099-01-01T00:00:00.000Z' WHERE id = ?",
        [id],
      ),
    );
    const res = await call('POST', `/users/${id}/reset-password`, {
      temporaryPassword: 'nouveau temporaire',
    });
    expect(res.statusCode).toBe(204);
    expect(sessions(id)).toBe(0);
    t.clock.advance(7000);
    const s = await t.login('paul', 'nouveau temporaire');
    expect((await call('GET', '/users', undefined, s)).json().error.code).toBe('FORBIDDEN');
  });

  it('anonymisation : pas soi-même, compte figé, nom remplacé, connexion impossible', async () => {
    expect((await call('POST', `/users/${adminId}/anonymize`, { confirm: true })).statusCode).toBe(
      409,
    );
    const id = await t.createUser({ username: 'paul' });
    expect((await call('POST', `/users/${id}/anonymize`, {})).statusCode).toBe(400);
    expect((await call('POST', `/users/${id}/anonymize`, { confirm: true })).statusCode).toBe(204);
    const list = (await call('GET', '/users')).json<{ id: number }[]>();
    const row = list.find((u) => u.id === id);
    expect(row).toMatchObject({
      username: `#ancien-${id}`,
      displayName: `Ancien utilisateur #${id}`,
      isActive: false,
      isAnonymized: true,
    });
    expect((await call('PATCH', `/users/${id}`, { isActive: true })).json().error.code).toBe(
      'IMMUTABLE',
    );
    expect(
      (
        await call('POST', `/users/${id}/reset-password`, {
          temporaryPassword: 'nouveau temporaire',
        })
      ).statusCode,
    ).toBe(409);
    const login = await t.request({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: `#ancien-${id}`, password: PASSWORD },
    });
    expect(login.statusCode).toBe(401);
  });

  it('RT-05 : anonymisation sans collision possible avec un identifiant existant', async () => {
    const id = await t.createUser({ username: 'paul' });
    // Un utilisateur réserve l'identifiant que l'ancien schéma aurait attribué.
    await t.createUser({ username: `ancien-${id}` });
    const res = await call('POST', `/users/${id}/anonymize`, { confirm: true });
    expect(res.statusCode, res.body).toBe(204);
    const row = (await call('GET', '/users')).json<{ id: number; username: string }[]>();
    expect(row.find((u) => u.id === id)?.username).toBe(`#ancien-${id}`);
    // Le préfixe réservé n'est pas saisissable : aucun compte ne peut le préempter.
    const squat = await call('POST', '/users', {
      username: `#ancien-${id + 1}`,
      displayName: 'Squat',
      role: 'user',
      temporaryPassword: 'mot de passe temporaire',
    });
    expect(squat.statusCode).toBe(400);
  });

  it('export RGPD', async () => {
    const id = await t.createUser({ username: 'paul' });
    t.clock.advance(7000);
    await t.login('paul');
    const res = await call('GET', `/users/${id}/export`);
    expect(res.statusCode).toBe(200);
    const out = res.json<{
      user: { username: string };
      sessions: unknown[];
      auditEntries: { action: string }[];
      movementsCount: number;
    }>();
    expect(out.user.username).toBe('paul');
    expect(out.sessions).toHaveLength(1);
    expect(out.auditEntries.map((a) => a.action)).toContain('AUTH_LOGIN_OK');
    expect(out.movementsCount).toBe(0);
    expect(JSON.stringify(out)).not.toMatch(/csrf|token|hash/i);
  });

  it('404 sur compte inexistant, 400 sur identifiant invalide', async () => {
    expect((await call('PATCH', '/users/999', { displayName: 'x' })).statusCode).toBe(404);
    expect((await call('POST', '/users/999/unlock')).statusCode).toBe(404);
    expect((await call('GET', '/users/abc/export')).statusCode).toBe(400);
    expect((await call('PATCH', `/users/${adminId}`, {})).statusCode).toBe(400);
  });

  it('un utilisateur standard reçoit 403 et le refus est audité (1/min/route)', async () => {
    await t.createUser({ username: 'paul' });
    t.clock.advance(7000);
    const paul = await t.login('paul');
    for (let i = 0; i < 3; i++)
      expect((await call('GET', '/users', undefined, paul)).statusCode).toBe(403);
    expect(auditActions(t).filter((a) => a.action === 'ACCESS_DENIED')).toHaveLength(1);
    t.clock.advance(61_000);
    await call('GET', '/users', undefined, paul);
    expect(auditActions(t).filter((a) => a.action === 'ACCESS_DENIED')).toHaveLength(2);
  });
});
