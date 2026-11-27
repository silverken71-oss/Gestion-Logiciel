/**
 * Assistant de premier démarrage (§5.2, EF-95, ENF-06) : aucun compte ni mot de passe par défaut.
 * - `/setup` n'est possible que tant qu'aucun utilisateur n'existe (sinon 409) ;
 * - hors boucle locale (ou sur le canal distant), le jeton d'installation est exigé ;
 * - crée l'admin, le nom du cabinet, le fuseau, les 4 emplacements par défaut (EF-30), ouvre la
 *   session et renvoie le code de récupération des sauvegardes (une seule fois).
 *
 * Les clés de sauvegarde (X25519 enveloppée par le code de récupération) relèvent de WP7, qui
 * s'enregistre via `setBackupKeyInitializer` ; la préparation (scrypt) se fait hors transaction.
 */
import type { FastifyInstance } from 'fastify';
import { SETTINGS_DEFINITIONS } from '@gestion-stock/shared/schemas/settings';
import type { SetupInput } from '@gestion-stock/shared/schemas/auth';
import type { z } from 'zod';
import type { AppDeps } from '../../app.js';
import type { Tx } from '../../db/tx.js';
import { AppError } from '../../errors.js';
import { recoveryCode, safeEqual } from '../../crypto/tokens.js';
import { isLoopback } from '../../http/ip-guard.js';
import type { AuthRuntime } from '../../http/security.js';
import type { CreatedSession } from '../../http/session.js';
import type { Channel } from '../../types.js';
import { assertPasswordPolicy } from '../auth/password-policy.js';
import type { RequestMeta } from '../auth/service.js';
import {
  countUsers,
  readSetting,
  toPublicUser,
  writeSetting,
  type UserRow,
} from '../users/repo.js';

/**
 * Prépare (hors transaction : scrypt est asynchrone) le matériel de récupération des sauvegardes,
 * puis l'applique dans la transaction de l'installation. Branchement WP7 prévu :
 *   setBackupKeyInitializer(app, async () => {
 *     const m = await prepareRecoveryMaterial();
 *     return { recoveryCode: m.recoveryCode,
 *              apply: (tx, userId, now) => storeRecoveryMaterial(tx, keystore, m, now, userId) };
 *   });
 */
export interface PreparedBackupKeys {
  recoveryCode: string;
  apply: (tx: Tx, adminUserId: number, now: Date) => void;
}
export type BackupKeyInitializer = () => Promise<PreparedBackupKeys>;

const BACKUP_INIT = Symbol('gs.backupKeyInitializer');

/** Point d'extension pour WP7 : appelé à l'installation avec le code de récupération généré. */
export function setBackupKeyInitializer(app: FastifyInstance, init: BackupKeyInitializer): void {
  (app as unknown as Record<symbol, BackupKeyInitializer>)[BACKUP_INIT] = init;
}

function getBackupKeyInitializer(app: FastifyInstance): BackupKeyInitializer | undefined {
  return (app as unknown as Record<symbol, BackupKeyInitializer | undefined>)[BACKUP_INIT];
}

export const DEFAULT_LOCATIONS = [
  { name: 'Salle de soin', type: 'salle_soin' },
  { name: 'Réserve', type: 'reserve' },
  { name: 'Frigo', type: 'frigo' },
  { name: 'Trousse de visite', type: 'trousse_visite' },
] as const;

type ParsedSetup = z.output<typeof SetupInput>;

export function createSetupService(app: FastifyInstance, deps: AppDeps, rt: AuthRuntime) {
  const { read, withTx, clock, audit } = deps;

  function checkToken(input: ParsedSetup, ip: string, channel: Channel): void {
    if (channel === 'local' && isLoopback(ip)) return;
    const expected = rt.options.setupTokenStore?.read() ?? null;
    if (!expected || !input.setupToken || !safeEqual(input.setupToken, expected)) {
      throw AppError.of('SETUP_TOKEN_INVALID');
    }
  }

  return {
    needsSetup(): boolean {
      return countUsers(read) === 0;
    },

    async setup(
      input: ParsedSetup,
      meta: RequestMeta,
      channel: Channel,
    ): Promise<{
      user: ReturnType<typeof toPublicUser>;
      session: CreatedSession;
      recoveryCode: string;
    }> {
      if (countUsers(read) > 0) throw AppError.of('SETUP_ALREADY_DONE');
      checkToken(input, meta.ip, channel);

      const tz = SETTINGS_DEFINITIONS.timezone.safeParse(input.timezone);
      if (!tz.success) {
        throw AppError.of('VALIDATION_ERROR', undefined, {
          fields: { timezone: 'Fuseau horaire inconnu' },
        });
      }
      assertPasswordPolicy(
        input.admin.password,
        {
          username: input.admin.username,
          cabinetName: input.cabinetName,
          ...(rt.options.commonPasswords ? { common: rt.options.commonPasswords } : {}),
        },
        'admin.password',
      );

      const hash = await rt.hasher.hash(input.admin.password);
      const init = getBackupKeyInitializer(app);
      const prepared = init ? await init() : undefined;
      // Sans WP7, un code est tout de même généré (format contractuel), sans clés associées.
      const code = prepared?.recoveryCode ?? recoveryCode();

      const result = withTx((tx) => {
        if (countUsers(tx) > 0) throw AppError.of('SETUP_ALREADY_DONE');
        const now = clock.now().toISOString();
        const userId = tx.run(
          `INSERT INTO users (username, display_name, role, password_hash, must_change_password,
             password_changed_at, created_at, updated_at)
           VALUES (?, ?, 'admin', ?, 0, ?, ?, ?)`,
          [input.admin.username, input.admin.displayName, hash, now, now, now],
        ).lastInsertRowid;
        writeSetting(tx, 'cabinetName', input.cabinetName, now, userId);
        writeSetting(tx, 'timezone', tz.data, now, userId);
        const locations: string[] = [];
        if (input.createDefaultLocations) {
          const period = readSetting<number>(tx, 'defaultKitPeriodDays');
          for (const loc of DEFAULT_LOCATIONS) {
            tx.run(
              'INSERT OR IGNORE INTO locations (name, type, check_period_days, created_at) VALUES (?, ?, ?, ?)',
              [loc.name, loc.type, loc.type === 'trousse_visite' ? period : null, now],
            );
            locations.push(loc.name);
          }
        }
        prepared?.apply(tx, userId, clock.now());
        const session = rt.sessions.create(tx, userId, meta);
        const actor = { userId, role: 'admin' as const, sessionId: session.tokenHash };
        audit.record(tx, actor, {
          action: 'SETUP_DONE',
          entityType: 'user',
          entityId: userId,
          data: {
            cabinetName: input.cabinetName,
            timezone: tz.data,
            defaultLocations: locations,
            backupKeysInitialized: prepared !== undefined,
            viaSetupToken: !(channel === 'local' && isLoopback(meta.ip)),
          },
          ip: meta.ip,
        });
        const user = tx.get<UserRow>(
          'SELECT id, username, display_name, role FROM users WHERE id = ?',
          [userId],
        )!;
        return { user: toPublicUser(user), session };
      });
      rt.options.setupTokenStore?.consume();
      return { ...result, recoveryCode: code };
    },
  };
}
