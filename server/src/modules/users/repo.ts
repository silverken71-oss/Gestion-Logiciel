/** Accès SQL aux comptes (WP1). Requêtes préparées uniquement ; le hachage ne sort jamais d'ici. */
import type { Role } from '@gestion-stock/shared';
import { SETTINGS_DEFAULTS, type SettingKey } from '@gestion-stock/shared/schemas/settings';
import type { PublicUser } from '@gestion-stock/shared/schemas/auth';
import type { UserSummary } from '@gestion-stock/shared/schemas/users';
import type { Tx } from '../../db/tx.js';
import { AppError } from '../../errors.js';

export interface UserRow {
  id: number;
  username: string;
  display_name: string;
  role: Role;
  password_hash: string;
  must_change_password: number;
  is_active: number;
  is_anonymized: number;
  failed_logins: number;
  locked_until: string | null;
  password_changed_at: string;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export function findUserById(tx: Tx, id: number): UserRow | undefined {
  return tx.get<UserRow>(
    'SELECT id, username, display_name, role, password_hash, must_change_password, is_active, is_anonymized, failed_logins, locked_until, password_changed_at, last_login_at, created_at, updated_at FROM users WHERE id = ?',
    [id],
  );
}

export function findUserByUsername(tx: Tx, username: string): UserRow | undefined {
  return tx.get<UserRow>(
    'SELECT id, username, display_name, role, password_hash, must_change_password, is_active, is_anonymized, failed_logins, locked_until, password_changed_at, last_login_at, created_at, updated_at FROM users WHERE username = ?',
    [username],
  );
}

export function getUserOr404(tx: Tx, id: number): UserRow {
  const row = findUserById(tx, id);
  if (!row) throw AppError.of('NOT_FOUND');
  return row;
}

export function listUserRows(tx: Tx): UserRow[] {
  return tx.all<UserRow>(
    'SELECT id, username, display_name, role, password_hash, must_change_password, is_active, is_anonymized, failed_logins, locked_until, password_changed_at, last_login_at, created_at, updated_at FROM users ORDER BY is_active DESC, display_name, id',
  );
}

export function countUsers(tx: Tx): number {
  return tx.get<{ n: number }>('SELECT count(*) AS n FROM users')?.n ?? 0;
}

export function countActiveAdmins(tx: Tx): number {
  return (
    tx.get<{ n: number }>(
      "SELECT count(*) AS n FROM users WHERE role = 'admin' AND is_active = 1 AND is_anonymized = 0",
    )?.n ?? 0
  );
}

export function toPublicUser(row: UserRow): PublicUser {
  return { id: row.id, username: row.username, displayName: row.display_name, role: row.role };
}

export function toSummary(row: UserRow, now: Date): UserSummary {
  const locked = row.locked_until !== null && Date.parse(row.locked_until) > now.getTime();
  return {
    ...toPublicUser(row),
    isActive: row.is_active === 1,
    isAnonymized: row.is_anonymized === 1,
    mustChangePassword: row.must_change_password === 1,
    lockedUntil: locked ? row.locked_until : null,
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
  };
}

/** Lit un réglage (JSON) ; défaut de `SETTINGS_DEFAULTS` si absent ou illisible. */
export function readSetting<T>(tx: Tx, key: SettingKey, fallback?: T): T {
  const row = tx.get<{ value_json: string }>('SELECT value_json FROM settings WHERE key = ?', [
    key,
  ]);
  const def = (fallback ?? (SETTINGS_DEFAULTS as Record<string, unknown>)[key]) as T;
  if (!row) return def;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return def;
  }
}

export function writeSetting(
  tx: Tx,
  key: SettingKey,
  value: unknown,
  now: string,
  by: number | null,
): void {
  tx.run(
    `INSERT INTO settings (key, value_json, updated_at, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json,
       updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    [key, JSON.stringify(value), now, by],
  );
}
