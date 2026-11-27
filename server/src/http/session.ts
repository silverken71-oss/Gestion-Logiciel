/**
 * Sessions serveur (§5.3, ENF-03) — pas de JWT.
 * - Jeton 256 bits (base64url) dans le cookie `__Host-gs_sid` (`HttpOnly; Secure; SameSite=Strict;
 *   Path=/`, sans `Domain` ni `Max-Age`) ; seul son SHA-256 est stocké (`sessions.token_hash`).
 * - Expirations vérifiées côté serveur : inactivité (`sessionIdleMinutes`, défaut 30 min) et
 *   absolue 12 h. `last_seen_at` est rafraîchi au plus une fois par minute.
 * - 10 sessions au plus par compte (les plus anciennes sont révoquées).
 */
import type { FastifyRequest } from 'fastify';
import type { Role } from '@gestion-stock/shared';
import { SETTINGS_DEFAULTS } from '@gestion-stock/shared/schemas/settings';
import type { Tx, WithTx } from '../db/tx.js';
import { randomToken, sha256Hex } from '../crypto/tokens.js';
import type { Clock } from '../types.js';
import type { SessionInfo } from './register-route.js';

export const SESSION_COOKIE = '__Host-gs_sid';
export const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;
export const LAST_SEEN_RESOLUTION_MS = 60 * 1000;
export const MAX_SESSIONS_PER_USER = 10;
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;
const USER_AGENT_MAX = 300;

/** Session résolue, avec le jeton CSRF synchronisé (jamais exposé hors de WP1). */
export interface ResolvedSession extends SessionInfo {
  csrfToken: string;
  tokenHash: string;
}

export interface CreatedSession {
  token: string;
  tokenHash: string;
  csrfToken: string;
}

interface SessionRow {
  token_hash: string;
  user_id: number;
  csrf_token: string;
  last_seen_at: string;
  expires_at: string;
  role: Role;
  is_active: number;
  is_anonymized: number;
  must_change_password: number;
  idle_json: string | null;
}

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

/** Lit le jeton de session de l'en-tête `Cookie` (premier cookie du nom, format strict). */
export function readSessionToken(request: FastifyRequest): string | null {
  const header = request.headers.cookie;
  if (typeof header !== 'string' || header.length > 8192) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== SESSION_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    return TOKEN_FORMAT.test(value) ? value : null;
  }
  return null;
}

export function idleMinutes(raw: string | null | undefined): number {
  if (raw) {
    try {
      const v: unknown = JSON.parse(raw);
      if (typeof v === 'number' && Number.isInteger(v) && v >= 5 && v <= 240) return v;
    } catch {
      /* valeur illisible : défaut */
    }
  }
  return SETTINGS_DEFAULTS.sessionIdleMinutes;
}

export interface SessionStoreDeps {
  read: Tx;
  withTx: WithTx;
  clock: Clock;
}

export interface SessionStore {
  /** Crée une session (dans la transaction appelante) ; révoque l'excédent au-delà de 10. */
  create(
    tx: Tx,
    userId: number,
    meta: { ip: string; userAgent?: string | undefined },
  ): CreatedSession;
  /** Résout un jeton brut ; `expired` si la session existait mais a expiré (supprimée). */
  resolve(token: string): { session: ResolvedSession | null; expired: boolean };
  revoke(tx: Tx, tokenHash: string): void;
  revokeAllForUser(tx: Tx, userId: number, exceptTokenHash?: string): number;
  /** Purge des sessions expirées (job horaire, WP4 `housekeeping`). */
  purgeExpired(tx: Tx): number;
}

export function createSessionStore(deps: SessionStoreDeps): SessionStore {
  const { read, withTx, clock } = deps;

  return {
    create(tx, userId, meta) {
      const now = clock.now();
      const token = randomToken(32);
      const tokenHash = sha256Hex(token);
      const csrfToken = randomToken(32);
      const ua = meta.userAgent ? meta.userAgent.slice(0, USER_AGENT_MAX) : null;
      tx.run(
        `INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, last_seen_at, expires_at, ip, user_agent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tokenHash,
          userId,
          csrfToken,
          now.toISOString(),
          now.toISOString(),
          new Date(now.getTime() + SESSION_ABSOLUTE_MS).toISOString(),
          meta.ip.slice(0, 45),
          ua,
        ],
      );
      // La session créée est toujours conservée ; les plus anciennes au-delà de 10 sont révoquées.
      tx.run(
        `DELETE FROM sessions WHERE token_hash IN (
           SELECT token_hash FROM sessions WHERE user_id = ? AND token_hash <> ?
           ORDER BY created_at DESC, last_seen_at DESC LIMIT -1 OFFSET ?)`,
        [userId, tokenHash, MAX_SESSIONS_PER_USER - 1],
      );
      return { token, tokenHash, csrfToken };
    },

    resolve(token) {
      const tokenHash = sha256Hex(token);
      const row = read.get<SessionRow>(
        `SELECT s.token_hash, s.user_id, s.csrf_token, s.last_seen_at, s.expires_at,
                u.role, u.is_active, u.is_anonymized, u.must_change_password,
                (SELECT value_json FROM settings WHERE key = 'sessionIdleMinutes') AS idle_json
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = ?`,
        [tokenHash],
      );
      if (!row) return { session: null, expired: false };
      const now = clock.now().getTime();
      const lastSeen = Date.parse(row.last_seen_at);
      const idleMs = idleMinutes(row.idle_json) * 60 * 1000;
      if (now >= Date.parse(row.expires_at) || now - lastSeen > idleMs) {
        withTx((tx) => tx.run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]));
        return { session: null, expired: true };
      }
      if (now - lastSeen >= LAST_SEEN_RESOLUTION_MS) {
        withTx((tx) =>
          tx.run('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?', [
            new Date(now).toISOString(),
            tokenHash,
          ]),
        );
      }
      return {
        session: {
          actor: { userId: row.user_id, role: row.role, sessionId: tokenHash },
          isActive: row.is_active === 1 && row.is_anonymized === 0,
          mustChangePassword: row.must_change_password === 1,
          csrfToken: row.csrf_token,
          tokenHash,
        },
        expired: false,
      };
    },

    revoke(tx, tokenHash) {
      tx.run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
    },

    revokeAllForUser(tx, userId, exceptTokenHash) {
      return tx.run('DELETE FROM sessions WHERE user_id = ? AND token_hash IS NOT ?', [
        userId,
        exceptTokenHash ?? null,
      ]).changes;
    },

    purgeExpired(tx) {
      return tx.run('DELETE FROM sessions WHERE expires_at <= ?', [clock.now().toISOString()])
        .changes;
    },
  };
}
