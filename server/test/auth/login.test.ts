import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE } from '../../src/http/session.js';
import { sha256Hex } from '../../src/crypto/tokens.js';
import { lockDurationMs } from '../../src/modules/auth/service.js';
import {
  auditActions,
  cookieFrom,
  createAuthTestApp,
  ORIGIN,
  PASSWORD,
  type AuthTestApp,
} from './helpers.js';

let t: AuthTestApp;
beforeEach(async () => {
  t = await createAuthTestApp();
});
afterEach(async () => {
  await t.close();
});

const login = (username: string, password: string, headers: Record<string, string> = {}) =>
  t.request({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username, password },
    headers,
  });

function sessionCount(userId: number): number {
  return t.app.deps.read.get<{ n: number }>(
    'SELECT count(*) AS n FROM sessions WHERE user_id = ?',
    [userId],
  )!.n;
}

describe('connexion', () => {
  it('ouvre une session : cookie __Host- HttpOnly Secure SameSite=Strict, jeton haché en base', async () => {
    const id = await t.createUser({ username: 'marie', role: 'admin' });
    const res = await login('MARIE', PASSWORD);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.user).toEqual({ id, username: 'marie', displayName: 'Nom marie', role: 'admin' });
    expect(body.mustChangePassword).toBe(false);
    expect(body.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const setCookie = String(res.headers['set-cookie']);
    expect(setCookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]{43}; `));
    for (const attr of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Strict'])
      expect(setCookie).toContain(attr);
    expect(setCookie).not.toMatch(/Domain|Max-Age|Expires/i);

    const token = cookieFrom(res)!.split('=')[1]!;
    const rows = t.app.deps.read.all<{ token_hash: string }>('SELECT token_hash FROM sessions');
    expect(rows).toEqual([{ token_hash: sha256Hex(token) }]);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(auditActions(t).map((a) => a.action)).toEqual(['AUTH_LOGIN_OK']);
  });

  it('GET /auth/me renvoie le profil, le jeton CSRF et les réglages publics', async () => {
    await t.createUser({ username: 'marie' });
    const s = await t.login('marie');
    const res = await t.request({ method: 'GET', url: '/api/v1/auth/me', session: s });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.csrfToken).toBe(s.csrf);
    expect(body.idleTimeoutSec).toBe(30 * 60);
    expect(body.publicSettings.cabinetName).toBe('Mon cabinet');
    expect(body.user.lastLoginAt).toBe(t.clock.now().toISOString());
    expect(JSON.stringify(body)).not.toMatch(/scrypt|password_hash/);
  });

  it('refuse un anonyme sur /auth/me (401) et efface un cookie inconnu', async () => {
    const res = await t.request({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: `${SESSION_COOKIE}=${'A'.repeat(43)}` },
    });
    expect(res.statusCode).toBe(401);
    expect(String(res.headers['set-cookie'])).toContain('Max-Age=0');
  });

  it('anti-fixation : la session présentée avant la connexion est détruite et un nouveau jeton émis', async () => {
    await t.createUser({ username: 'marie' });
    const first = await t.login('marie');
    const res = await login('marie', PASSWORD, { cookie: first.cookie });
    const second = cookieFrom(res)!;
    expect(second).not.toBe(first.cookie);
    const old = await t.request({ method: 'GET', url: '/api/v1/auth/me', session: first });
    expect(old.statusCode).toBe(401);
    const fresh = await t.request({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: second },
    });
    expect(fresh.statusCode).toBe(200);
  });

  it('un jeton fourni par un attaquant n’est jamais adopté', async () => {
    await t.createUser({ username: 'marie' });
    const planted = 'B'.repeat(43);
    const res = await login('marie', PASSWORD, { cookie: `${SESSION_COOKIE}=${planted}` });
    expect(cookieFrom(res)).not.toContain(planted);
    const me = await t.request({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: `${SESSION_COOKIE}=${planted}` },
    });
    expect(me.statusCode).toBe(401);
  });

  it('au plus 10 sessions par compte', async () => {
    const id = await t.createUser({ username: 'marie' });
    for (let i = 0; i < 12; i++) {
      await t.login('marie');
      t.clock.advance(7000); // reste sous 10 connexions/min/IP
    }
    expect(sessionCount(id)).toBe(10);
  });

  it('ré-hache de façon transparente si les paramètres ont changé', async () => {
    const id = await t.createUser({ username: 'marie' });
    t.app.deps.withTx((tx) =>
      tx.run('UPDATE users SET password_hash = replace(password_hash, ?, ?) WHERE id = ?', [
        'x',
        'x',
        id,
      ]),
    );
    // Hachage aux paramètres ln=11 → la connexion le remplace par ln=10 (paramètres courants).
    const { PasswordHasher } = await import('../../src/crypto/password.js');
    const old = await new PasswordHasher({ params: { ln: 11, r: 8, p: 1 } }).hash(PASSWORD);
    t.app.deps.withTx((tx) => tx.run('UPDATE users SET password_hash = ? WHERE id = ?', [old, id]));
    expect((await login('marie', PASSWORD)).statusCode).toBe(200);
    const hash = t.app.deps.read.get<{ h: string }>(
      'SELECT password_hash AS h FROM users WHERE id = ?',
      [id],
    )!.h;
    expect(hash).toMatch(/^\$scrypt\$v=1\$ln=10,r=8,p=1\$/);
  });
});

describe('anti-énumération et temps constant', () => {
  it('identifiant inconnu, mauvais mot de passe, compte désactivé : réponse identique', async () => {
    await t.createUser({ username: 'marie' });
    await t.createUser({ username: 'paul', isActive: false });
    const a = await login('inconnu', PASSWORD);
    const b = await login('marie', 'mauvais mot de passe');
    const c = await login('paul', PASSWORD);
    for (const r of [a, b, c]) {
      expect(r.statusCode).toBe(401);
      expect(r.json()).toEqual(a.json());
      expect(r.json().error.code).toBe('INVALID_CREDENTIALS');
      expect(r.headers['set-cookie']).toBeUndefined();
    }
  });

  it('exactement une dérivation scrypt dans chaque cas d’échec', async () => {
    await t.createUser({ username: 'marie' });
    await t.createUser({ username: 'paul', isActive: false });
    // Verrouille « lucie ».
    const lucie = await t.createUser({ username: 'lucie' });
    t.app.deps.withTx((tx) =>
      tx.run('UPDATE users SET locked_until = ? WHERE id = ?', ['2099-01-01T00:00:00.000Z', lucie]),
    );
    await login('inconnu', PASSWORD); // amorce le hachage factice
    for (const [u, p] of [
      ['inconnu', PASSWORD],
      ['marie', 'mauvais mot de passe'],
      ['paul', PASSWORD],
      ['lucie', PASSWORD],
    ] as const) {
      const before = t.hasher.derivations;
      expect((await login(u, p)).statusCode).toBe(401);
      expect(t.hasher.derivations - before).toBe(1);
    }
  });

  it('durée comparable entre identifiant inconnu et mot de passe faux', async () => {
    await t.createUser({ username: 'marie' });
    await login('inconnu', PASSWORD);
    const time = async (u: string): Promise<number> => {
      const start = performance.now();
      await login(u, 'mauvais mot de passe');
      return performance.now() - start;
    };
    const known: number[] = [];
    const unknown: number[] = [];
    for (let i = 0; i < 12; i++) {
      known.push(await time('marie'));
      unknown.push(await time(`inconnu${i}`));
    }
    const median = (v: number[]) => [...v].sort((x, y) => x - y)[Math.floor(v.length / 2)]!;
    // Le hacheur de test est volontairement rapide : quelques millisecondes d'écart dues à la
    // machine (runners Windows partagés) ne révèlent rien. L'égalité du travail cryptographique
    // est garantie par le test « exactement une dérivation scrypt » ; ici on borne l'écart
    // relatif OU absolu (moins de 25 ms).
    const [u, k] = [median(unknown), median(known)];
    const comparable = Math.abs(u - k) < 25 || (u > k * 0.4 && u < k * 2.5);
    expect(comparable, `médianes : inconnu ${u.toFixed(1)} ms, connu ${k.toFixed(1)} ms`).toBe(
      true,
    );
  });

  it('l’échec est audité avec l’identifiant tronqué, jamais le mot de passe', async () => {
    const long = `${'x'.repeat(64)}`;
    await login(long, 'secret-tres-confidentiel');
    const [entry] = auditActions(t);
    expect(entry!.action).toBe('AUTH_LOGIN_FAIL');
    expect(entry!.user_id).toBeNull();
    expect(JSON.parse(entry!.data_json).username).toHaveLength(64);
    expect(entry!.data_json).not.toContain('secret-tres-confidentiel');
  });
});

describe('verrouillage progressif', () => {
  it('calcule 15, 30, 60 min… plafonné à 24 h', () => {
    expect(lockDurationMs(4)).toBeNull();
    expect(lockDurationMs(5)).toBe(15 * 60_000);
    expect(lockDurationMs(6)).toBeNull();
    expect(lockDurationMs(10)).toBe(30 * 60_000);
    expect(lockDurationMs(15)).toBe(60 * 60_000);
    expect(lockDurationMs(100)).toBe(24 * 3600_000);
  });

  it('verrouille après 5 échecs, même avec le bon mot de passe ensuite, puis se libère', async () => {
    const id = await t.createUser({ username: 'marie' });
    for (let i = 0; i < 5; i++)
      expect((await login('marie', `faux mot ${i}`)).statusCode).toBe(401);
    const locked = await login('marie', PASSWORD);
    expect(locked.statusCode).toBe(401);
    expect(locked.json().error.code).toBe('INVALID_CREDENTIALS');
    expect(auditActions(t).filter((a) => a.action === 'AUTH_LOCKED')).toHaveLength(1);

    t.clock.advance(15 * 60_000 + 1);
    expect((await login('marie', PASSWORD)).statusCode).toBe(200);
    const row = t.app.deps.read.get<{ f: number; l: string | null }>(
      'SELECT failed_logins AS f, locked_until AS l FROM users WHERE id = ?',
      [id],
    );
    expect(row).toEqual({ f: 0, l: null });
  });

  it('second verrou de 30 min après 10 échecs consécutifs', async () => {
    const id = await t.createUser({ username: 'marie' });
    for (let i = 0; i < 5; i++) await login('marie', 'faux');
    t.clock.advance(15 * 60_000 + 1);
    for (let i = 0; i < 5; i++) await login('marie', 'faux');
    const until = t.app.deps.read.get<{ l: string }>(
      'SELECT locked_until AS l FROM users WHERE id = ?',
      [id],
    )!.l;
    expect(Date.parse(until) - t.clock.now().getTime()).toBe(30 * 60_000);
  });

  it('l’admin déverrouille le compte', async () => {
    await t.createUser({ username: 'admin', role: 'admin' });
    const admin = await t.login('admin');
    const id = await t.createUser({ username: 'marie' });
    for (let i = 0; i < 5; i++) await login('marie', 'faux');
    const res = await t.request({
      method: 'POST',
      url: `/api/v1/users/${id}/unlock`,
      session: admin,
    });
    expect(res.statusCode).toBe(204);
    expect((await login('marie', PASSWORD)).statusCode).toBe(200);
    expect(auditActions(t).some((a) => a.action === 'USER_UNLOCKED')).toBe(true);
  });
});

describe('limitation par IP', () => {
  it('429 au-delà de 10 tentatives par minute, avec Retry-After', async () => {
    for (let i = 0; i < 10; i++) expect((await login(`u${i}`, 'x')).statusCode).toBe(401);
    const res = await login('u', 'x');
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    // Une autre IP n'est pas affectée.
    const other = await t.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: '192.168.1.20',
      headers: { origin: ORIGIN },
      payload: { username: 'u', password: 'x' },
    });
    expect(other.statusCode).toBe(401);
    t.clock.advance(61_000);
    expect((await login('u', 'x')).statusCode).toBe(401);
  });

  it('100 tentatives par heure au plus', async () => {
    for (let i = 0; i < 100; i++) {
      if (i % 10 === 0 && i > 0) t.clock.advance(61_000);
      await login('u', 'x');
    }
    t.clock.advance(61_000);
    expect((await login('u', 'x')).statusCode).toBe(429);
  });
});

describe('expiration des sessions', () => {
  it('par inactivité (30 min par défaut, réglable)', async () => {
    await t.createUser({ username: 'marie' });
    const s = await t.login('marie');
    t.clock.advance(29 * 60_000);
    expect(
      (await t.request({ method: 'GET', url: '/api/v1/auth/me', session: s })).statusCode,
    ).toBe(200);
    t.clock.advance(29 * 60_000); // activité rafraîchie à la requête précédente
    expect(
      (await t.request({ method: 'GET', url: '/api/v1/auth/me', session: s })).statusCode,
    ).toBe(200);
    t.clock.advance(31 * 60_000);
    expect(
      (await t.request({ method: 'GET', url: '/api/v1/auth/me', session: s })).statusCode,
    ).toBe(401);
    expect(t.app.deps.read.get<{ n: number }>('SELECT count(*) AS n FROM sessions')!.n).toBe(0);
  });

  it('réglage sessionIdleMinutes pris en compte', async () => {
    await t.createUser({ username: 'marie' });
    t.app.deps.withTx((tx) =>
      tx.run("UPDATE settings SET value_json = '5' WHERE key = 'sessionIdleMinutes'"),
    );
    const s = await t.login('marie');
    t.clock.advance(6 * 60_000);
    expect(
      (await t.request({ method: 'GET', url: '/api/v1/auth/me', session: s })).statusCode,
    ).toBe(401);
  });

  it('absolue à 12 h même en activité', async () => {
    await t.createUser({ username: 'marie' });
    const s = await t.login('marie');
    for (let i = 0; i < 24; i++) {
      t.clock.advance(29 * 60_000);
      await t.request({ method: 'GET', url: '/api/v1/auth/me', session: s });
    }
    t.clock.advance(29 * 60_000);
    expect(
      (await t.request({ method: 'GET', url: '/api/v1/auth/me', session: s })).statusCode,
    ).toBe(401);
  });
});

describe('déconnexion et changement de mot de passe', () => {
  it('logout détruit la session et efface le cookie', async () => {
    await t.createUser({ username: 'marie' });
    const s = await t.login('marie');
    const res = await t.request({ method: 'POST', url: '/api/v1/auth/logout', session: s });
    expect(res.statusCode).toBe(204);
    expect(String(res.headers['set-cookie'])).toContain('Max-Age=0');
    expect(
      (await t.request({ method: 'GET', url: '/api/v1/auth/me', session: s })).statusCode,
    ).toBe(401);
    expect(auditActions(t).map((a) => a.action)).toContain('AUTH_LOGOUT');
  });

  it('change le mot de passe, régénère la session et révoque les autres', async () => {
    const id = await t.createUser({ username: 'marie' });
    const other = await t.login('marie');
    const s = await t.login('marie');
    const res = await t.request({
      method: 'POST',
      url: '/api/v1/auth/password',
      session: s,
      payload: { currentPassword: PASSWORD, newPassword: 'un tout nouveau secret' },
    });
    expect(res.statusCode).toBe(204);
    const fresh = cookieFrom(res)!;
    expect(fresh).not.toBe(s.cookie);
    expect(sessionCount(id)).toBe(1);
    for (const old of [s, other])
      expect(
        (await t.request({ method: 'GET', url: '/api/v1/auth/me', session: old })).statusCode,
      ).toBe(401);
    expect(
      (await t.request({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: fresh } }))
        .statusCode,
    ).toBe(200);
    expect((await login('marie', PASSWORD)).statusCode).toBe(401);
    expect((await login('marie', 'un tout nouveau secret')).statusCode).toBe(200);
  });

  it('refuse un mot de passe actuel faux, identique, courant ou contenant l’identifiant', async () => {
    await t.createUser({ username: 'marie' });
    const s = await t.login('marie');
    const change = (currentPassword: string, newPassword: string) =>
      t.request({
        method: 'POST',
        url: '/api/v1/auth/password',
        session: s,
        payload: { currentPassword, newPassword },
      });
    const wrong = await change('faux', 'un tout nouveau secret');
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.fields.currentPassword).toBeDefined();
    expect((await change(PASSWORD, PASSWORD)).json().error.code).toBe('PASSWORD_POLICY');
    const short = await change(PASSWORD, 'court');
    expect(short.statusCode).toBe(400); // < 12 caractères : schéma zod
    expect((await change(PASSWORD, 'Unbelievable')).statusCode).toBe(422);
    expect((await change(PASSWORD, 'Marie-2026-cabinet!')).statusCode).toBe(422);
    expect((await change(PASSWORD, 'mon cabinet est super')).statusCode).toBe(422);
  });

  it('limite les essais de changement de mot de passe par utilisateur', async () => {
    await t.createUser({ username: 'marie' });
    const s = await t.login('marie');
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await t.request({
        method: 'POST',
        url: '/api/v1/auth/password',
        session: s,
        payload: { currentPassword: `faux ${i}`, newPassword: 'un tout nouveau secret' },
      });
      codes.push(r.statusCode);
    }
    expect(codes).toEqual([400, 400, 400, 400, 400, 429]);
  });

  it('must_change_password : seules me, password et logout sont permises', async () => {
    await t.createUser({ username: 'marie', role: 'admin', mustChangePassword: true });
    const s = await t.login('marie');
    expect(
      (await t.request({ method: 'GET', url: '/api/v1/users', session: s })).json().error.code,
    ).toBe('PASSWORD_CHANGE_REQUIRED');
    expect(
      (await t.request({ method: 'GET', url: '/api/v1/auth/me', session: s })).statusCode,
    ).toBe(200);
    const res = await t.request({
      method: 'POST',
      url: '/api/v1/auth/password',
      session: s,
      payload: { currentPassword: PASSWORD, newPassword: 'un tout nouveau secret' },
    });
    expect(res.statusCode).toBe(204);
    const list = await t.request({
      method: 'GET',
      url: '/api/v1/users',
      headers: { cookie: cookieFrom(res)! },
    });
    expect(list.statusCode).toBe(200);
  });

  it('503 si la file de hachage est saturée', async () => {
    await t.createUser({ username: 'marie' });
    vi.spyOn(t.hasher, 'verify').mockRejectedValueOnce(
      (await import('../../src/errors.js')).AppError.of('SERVICE_BUSY'),
    );
    expect((await login('marie', PASSWORD)).statusCode).toBe(503);
  });
});
