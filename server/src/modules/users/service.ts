/**
 * Gestion des comptes par l'admin (EF-90, EF-96, §4.2, §5.3, §5.5).
 * Règles objet : dernier admin actif ni rétrogradable ni désactivable ni anonymisable ;
 * pas d'auto-anonymisation ; un compte anonymisé est figé. Révocation de toutes les sessions du
 * compte lors d'un changement de rôle, d'une désactivation, d'une réinitialisation ou d'une
 * anonymisation. Tout est audité (avant/après, jamais de mot de passe).
 */
import type { z } from 'zod';
import type {
  UpdateUserInput,
  CreateUserInput,
  UserExport,
} from '@gestion-stock/shared/schemas/users';
import type { AppDeps } from '../../app.js';
import type { Tx } from '../../db/tx.js';
import { AppError } from '../../errors.js';
import { UNUSABLE_PASSWORD_HASH } from '../../crypto/password.js';
import type { AuthRuntime } from '../../http/security.js';
import type { Actor } from '../../types.js';
import { assertPasswordPolicy } from '../auth/password-policy.js';
import {
  countActiveAdmins,
  findUserByUsername,
  getUserOr404,
  listUserRows,
  readSetting,
  toSummary,
  type UserRow,
} from './repo.js';

type CreateInput = z.output<typeof CreateUserInput>;
type UpdateInput = z.output<typeof UpdateUserInput>;

function isActiveAdmin(row: UserRow): boolean {
  return row.role === 'admin' && row.is_active === 1 && row.is_anonymized === 0;
}

function assertNotAnonymized(row: UserRow): void {
  if (row.is_anonymized === 1) throw AppError.of('IMMUTABLE');
}

export function createUsersService(deps: AppDeps, rt: AuthRuntime) {
  const { read, withTx, clock, audit } = deps;

  function policy(tx: Tx, password: string, username: string, field: string): void {
    assertPasswordPolicy(
      password,
      {
        username,
        cabinetName: readSetting<string>(tx, 'cabinetName'),
        ...(rt.options.commonPasswords ? { common: rt.options.commonPasswords } : {}),
      },
      field,
    );
  }

  return {
    list() {
      const now = clock.now();
      return listUserRows(read).map((r) => toSummary(r, now));
    },

    async create(actor: Actor, input: CreateInput, ip: string) {
      if (findUserByUsername(read, input.username)) {
        throw AppError.of('CONFLICT', undefined, {
          fields: { username: 'Identifiant déjà utilisé' },
        });
      }
      policy(read, input.temporaryPassword, input.username, 'temporaryPassword');
      const hash = await rt.hasher.hash(input.temporaryPassword);
      return withTx((tx) => {
        const now = clock.now().toISOString();
        const id = tx.run(
          `INSERT INTO users (username, display_name, role, password_hash, must_change_password,
             password_changed_at, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
          [input.username, input.displayName, input.role, hash, now, now, now],
        ).lastInsertRowid;
        audit.record(tx, actor, {
          action: 'USER_CREATED',
          entityType: 'user',
          entityId: id,
          data: { username: input.username, displayName: input.displayName, role: input.role },
          ip,
        });
        return toSummary(getUserOr404(tx, id), clock.now());
      });
    },

    update(actor: Actor, id: number, input: UpdateInput, ip: string) {
      return withTx((tx) => {
        const before = getUserOr404(tx, id);
        assertNotAnonymized(before);
        const role = input.role ?? before.role;
        const isActive = input.isActive === undefined ? before.is_active === 1 : input.isActive;
        const displayName = input.displayName ?? before.display_name;
        const losesAdmin = isActiveAdmin(before) && (role !== 'admin' || !isActive);
        if (losesAdmin && countActiveAdmins(tx) <= 1) throw AppError.of('LAST_ADMIN');

        const now = clock.now().toISOString();
        tx.run(
          'UPDATE users SET display_name = ?, role = ?, is_active = ?, updated_at = ? WHERE id = ?',
          [displayName, role, isActive ? 1 : 0, now, id],
        );
        const changes: Record<string, { before: unknown; after: unknown }> = {};
        if (displayName !== before.display_name)
          changes.displayName = { before: before.display_name, after: displayName };
        if (role !== before.role) changes.role = { before: before.role, after: role };
        if (isActive !== (before.is_active === 1))
          changes.isActive = { before: before.is_active === 1, after: isActive };
        const revoke = changes.role !== undefined || (changes.isActive !== undefined && !isActive);
        const revoked = revoke ? rt.sessions.revokeAllForUser(tx, id) : 0;
        if (Object.keys(changes).length > 0) {
          audit.record(tx, actor, {
            action: 'USER_UPDATED',
            entityType: 'user',
            entityId: id,
            data: { changes, sessionsRevoked: revoked },
            ip,
          });
        }
        return toSummary(getUserOr404(tx, id), clock.now());
      });
    },

    async resetPassword(actor: Actor, id: number, temporaryPassword: string, ip: string) {
      const target = getUserOr404(read, id);
      assertNotAnonymized(target);
      policy(read, temporaryPassword, target.username, 'temporaryPassword');
      const hash = await rt.hasher.hash(temporaryPassword);
      withTx((tx) => {
        assertNotAnonymized(getUserOr404(tx, id));
        const now = clock.now().toISOString();
        tx.run(
          `UPDATE users SET password_hash = ?, must_change_password = 1, password_changed_at = ?,
             failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?`,
          [hash, now, now, id],
        );
        const revoked = rt.sessions.revokeAllForUser(tx, id);
        audit.record(tx, actor, {
          action: 'USER_PASSWORD_RESET',
          entityType: 'user',
          entityId: id,
          data: { sessionsRevoked: revoked },
          ip,
        });
      });
    },

    unlock(actor: Actor, id: number, ip: string) {
      withTx((tx) => {
        const before = getUserOr404(tx, id);
        tx.run(
          'UPDATE users SET failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
          [clock.now().toISOString(), id],
        );
        audit.record(tx, actor, {
          action: 'USER_UNLOCKED',
          entityType: 'user',
          entityId: id,
          data: { failedLogins: before.failed_logins, lockedUntil: before.locked_until },
          ip,
        });
      });
    },

    anonymize(actor: Actor, id: number, ip: string) {
      if (actor.userId === id) {
        throw AppError.of('CONFLICT', undefined, {
          message: 'Vous ne pouvez pas anonymiser votre propre compte.',
        });
      }
      withTx((tx) => {
        const before = getUserOr404(tx, id);
        assertNotAnonymized(before);
        if (isActiveAdmin(before) && countActiveAdmins(tx) <= 1) throw AppError.of('LAST_ADMIN');
        const now = clock.now().toISOString();
        tx.run(
          `UPDATE users SET username = ?, display_name = ?, password_hash = ?, is_active = 0,
             is_anonymized = 1, must_change_password = 0, failed_logins = 0, locked_until = NULL,
             updated_at = ? WHERE id = ?`,
          // RT-05 : préfixe `#` interdit dans les identifiants saisis → aucune collision possible.
          [anonymizedUsername(id), `Ancien utilisateur #${id}`, UNUSABLE_PASSWORD_HASH, now, id],
        );
        const revoked = rt.sessions.revokeAllForUser(tx, id);
        // Les données de session (IP, navigateur) sont aussi des données personnelles.
        audit.record(tx, actor, {
          action: 'USER_ANONYMIZED',
          entityType: 'user',
          entityId: id,
          data: { sessionsRevoked: revoked },
          ip,
        });
      });
    },

    exportData(id: number): z.input<typeof UserExport> {
      const row = getUserOr404(read, id);
      return {
        user: toSummary(row, clock.now()),
        generatedAt: clock.now().toISOString(),
        sessions: read
          .all<{ created_at: string; last_seen_at: string; ip: string }>(
            'SELECT created_at, last_seen_at, ip FROM sessions WHERE user_id = ? ORDER BY created_at',
            [id],
          )
          .map((s) => ({ createdAt: s.created_at, lastSeenAt: s.last_seen_at, ip: s.ip })),
        auditEntries: read
          .all<{ ts: string; action: string; ip: string | null }>(
            'SELECT ts, action, ip FROM audit_log WHERE user_id = ? ORDER BY id',
            [id],
          )
          .map((a) => ({ ts: a.ts, action: a.action, ip: a.ip })),
        movementsCount:
          read.get<{ n: number }>('SELECT count(*) AS n FROM movements WHERE user_id = ?', [id])
            ?.n ?? 0,
      };
    },
  };
}

/**
 * Identifiant d'un compte anonymisé (RT-05) : `#ancien-<id>`. Le `#` est refusé par le schéma
 * `username` (lettres, chiffres, `._@-`) : aucun compte créé ne peut préempter cette valeur, et
 * l'`id` étant unique, deux anonymisations ne se heurtent jamais.
 */
export function anonymizedUsername(id: number): string {
  return `#ancien-${id}`;
}
