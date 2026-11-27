/**
 * Authentification (§5.2, §5.3) : connexion, déconnexion, profil, changement de mot de passe.
 *
 * Anti-énumération : identifiant inconnu, compte désactivé/anonymisé, verrouillé ou mauvais mot
 * de passe → même réponse 401 `INVALID_CREDENTIALS`, et toujours exactement UNE dérivation scrypt
 * (hachage factice si le compte n'existe pas).
 * Verrouillage progressif : tous les 5 échecs consécutifs, 15 min puis 30, 60… plafonné à 24 h ;
 * remise à zéro au succès ou par l'admin.
 */
import type { FastifyRequest } from 'fastify';
import type { PublicUser, PublicSettings } from '@gestion-stock/shared/schemas/auth';
import type { AppDeps } from '../../app.js';
import { AppError } from '../../errors.js';
import type { Tx } from '../../db/tx.js';
import type { AuthRuntime } from '../../http/security.js';
import type { CreatedSession } from '../../http/session.js';
import type { Actor } from '../../types.js';
import {
  findUserById,
  findUserByUsername,
  readSetting,
  toPublicUser,
  type UserRow,
} from '../users/repo.js';
import { assertPasswordPolicy } from './password-policy.js';

export const LOCK_THRESHOLD = 5;
const LOCK_BASE_MS = 15 * 60 * 1000;
const LOCK_MAX_MS = 24 * 60 * 60 * 1000;
const AUDIT_USERNAME_MAX = 64;

/** Durée du verrou après `failed` échecs consécutifs (null : pas de verrouillage). */
export function lockDurationMs(failed: number): number | null {
  if (failed < LOCK_THRESHOLD || failed % LOCK_THRESHOLD !== 0) return null;
  const step = failed / LOCK_THRESHOLD - 1;
  return Math.min(LOCK_BASE_MS * 2 ** Math.min(step, 10), LOCK_MAX_MS);
}

export interface RequestMeta {
  ip: string;
  userAgent?: string | undefined;
}

export function requestMeta(request: FastifyRequest): RequestMeta {
  const ua = request.headers['user-agent'];
  return { ip: request.ip, userAgent: typeof ua === 'string' ? ua : undefined };
}

export interface LoginOutcome {
  user: PublicUser;
  session: CreatedSession;
  mustChangePassword: boolean;
}

export function publicSettings(tx: Tx): PublicSettings {
  return {
    cabinetName: readSetting<string>(tx, 'cabinetName'),
    timezone: readSetting<string>(tx, 'timezone'),
    expiryTiers: readSetting<number[]>(tx, 'expiryTiers'),
    defaultKitPeriodDays: readSetting<number>(tx, 'defaultKitPeriodDays'),
    soundFeedback: readSetting<boolean>(tx, 'soundFeedback'),
    offlineEnabled: readSetting<boolean>(tx, 'offlineEnabled'),
  };
}

function isUsable(row: UserRow | undefined): row is UserRow {
  return row !== undefined && row.is_active === 1 && row.is_anonymized === 0;
}

export function createAuthService(deps: AppDeps, rt: AuthRuntime) {
  const { read, withTx, clock, audit } = deps;
  const { hasher, sessions } = rt;

  function fail(username: string, meta: RequestMeta, reason: string, userId?: number): AppError {
    withTx((tx) =>
      audit.record(tx, null, {
        action: 'AUTH_LOGIN_FAIL',
        ...(userId !== undefined ? { entityType: 'user', entityId: userId } : {}),
        data: { username: username.slice(0, AUDIT_USERNAME_MAX), reason },
        ip: meta.ip,
      }),
    );
    return AppError.of('INVALID_CREDENTIALS');
  }

  function recordFailure(row: UserRow, username: string, meta: RequestMeta): AppError {
    const now = clock.now();
    withTx((tx) => {
      const updated = tx.get<{ failed_logins: number }>(
        'UPDATE users SET failed_logins = failed_logins + 1 WHERE id = ? RETURNING failed_logins',
        [row.id],
      );
      const failed = updated?.failed_logins ?? row.failed_logins + 1;
      audit.record(tx, null, {
        action: 'AUTH_LOGIN_FAIL',
        entityType: 'user',
        entityId: row.id,
        data: { username: username.slice(0, AUDIT_USERNAME_MAX), reason: 'bad_password', failed },
        ip: meta.ip,
      });
      const duration = lockDurationMs(failed);
      if (duration !== null) {
        const until = new Date(now.getTime() + duration).toISOString();
        tx.run('UPDATE users SET locked_until = ? WHERE id = ?', [until, row.id]);
        audit.record(tx, null, {
          action: 'AUTH_LOCKED',
          entityType: 'user',
          entityId: row.id,
          data: { until, failed },
          ip: meta.ip,
        });
      }
    });
    return AppError.of('INVALID_CREDENTIALS');
  }

  return {
    async login(
      input: { username: string; password: string },
      meta: RequestMeta,
      previousSessionHash: string | null,
    ): Promise<LoginOutcome> {
      const row = findUserByUsername(read, input.username);
      if (!isUsable(row)) {
        const existing = row as UserRow | undefined;
        await hasher.verifyDummy(input.password);
        throw fail(input.username, meta, existing ? 'inactive' : 'unknown', existing?.id);
      }
      const locked =
        row.locked_until !== null && Date.parse(row.locked_until) > clock.now().getTime();
      const result = await hasher.verify(input.password, row.password_hash);
      if (locked) throw fail(input.username, meta, 'locked', row.id);
      if (!result.ok) throw recordFailure(row, input.username, meta);

      const newHash = result.needsRehash ? await hasher.hash(input.password) : null;
      return withTx((tx) => {
        const current = findUserById(tx, row.id);
        // Compte désactivé ou mot de passe changé pendant la vérification : refus.
        if (!isUsable(current) || current.password_hash !== row.password_hash) {
          throw AppError.of('INVALID_CREDENTIALS');
        }
        const now = clock.now().toISOString();
        tx.run(
          `UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ?,
             password_hash = COALESCE(?, password_hash), updated_at = ? WHERE id = ?`,
          [now, newHash, now, row.id],
        );
        // Anti-fixation : la session présentée avant la connexion est détruite, une neuve est émise.
        if (previousSessionHash) sessions.revoke(tx, previousSessionHash);
        tx.run('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?', [row.id, now]);
        const session = sessions.create(tx, row.id, meta);
        const actor: Actor = { userId: row.id, role: row.role, sessionId: session.tokenHash };
        audit.record(tx, actor, {
          action: 'AUTH_LOGIN_OK',
          entityType: 'user',
          entityId: row.id,
          ...(newHash ? { data: { rehashed: true } } : {}),
          ip: meta.ip,
        });
        return {
          user: toPublicUser(current),
          session,
          mustChangePassword: current.must_change_password === 1,
        };
      });
    },

    logout(actor: Actor, meta: RequestMeta): void {
      withTx((tx) => {
        sessions.revoke(tx, actor.sessionId);
        audit.record(tx, actor, {
          action: 'AUTH_LOGOUT',
          entityType: 'user',
          entityId: actor.userId,
          ip: meta.ip,
        });
      });
    },

    me(actor: Actor, csrfToken: string) {
      const row = findUserById(read, actor.userId);
      if (!row) throw AppError.of('UNAUTHENTICATED');
      return {
        user: {
          ...toPublicUser(row),
          mustChangePassword: row.must_change_password === 1,
          lastLoginAt: row.last_login_at,
        },
        csrfToken,
        publicSettings: publicSettings(read),
        idleTimeoutSec: readSetting<number>(read, 'sessionIdleMinutes') * 60,
      };
    },

    async changePassword(
      actor: Actor,
      input: { currentPassword: string; newPassword: string },
      meta: RequestMeta,
    ): Promise<CreatedSession> {
      const row = findUserById(read, actor.userId);
      if (!isUsable(row)) throw AppError.of('UNAUTHENTICATED');
      const check = await hasher.verify(input.currentPassword, row.password_hash);
      if (!check.ok) {
        throw AppError.of('VALIDATION_ERROR', undefined, {
          fields: { currentPassword: 'Mot de passe actuel incorrect.' },
        });
      }
      if (input.newPassword === input.currentPassword) {
        throw AppError.of('PASSWORD_POLICY', undefined, {
          fields: { newPassword: 'Choisissez un mot de passe différent de l’actuel.' },
        });
      }
      assertPasswordPolicy(
        input.newPassword,
        {
          username: row.username,
          cabinetName: readSetting<string>(read, 'cabinetName'),
          ...(rt.options.commonPasswords ? { common: rt.options.commonPasswords } : {}),
        },
        'newPassword',
      );
      const hash = await hasher.hash(input.newPassword);
      return withTx((tx) => {
        const now = clock.now().toISOString();
        const changed = tx.run(
          `UPDATE users SET password_hash = ?, must_change_password = 0, password_changed_at = ?,
             failed_logins = 0, locked_until = NULL, updated_at = ?
           WHERE id = ? AND password_hash = ?`,
          [hash, now, now, row.id, row.password_hash],
        );
        if (changed.changes !== 1) throw AppError.of('CONFLICT');
        // Toutes les sessions du compte sont révoquées ; la session courante est régénérée.
        sessions.revokeAllForUser(tx, row.id);
        const session = sessions.create(tx, row.id, meta);
        audit.record(tx, actor, {
          action: 'AUTH_PASSWORD_CHANGED',
          entityType: 'user',
          entityId: row.id,
          data: { otherSessionsRevoked: true },
          ip: meta.ip,
        });
        return session;
      });
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
