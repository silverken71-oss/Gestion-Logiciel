/**
 * Réglages généraux du cabinet (§4.2 `GET/PATCH /settings`, admin) : nom, fuseau, paliers de
 * péremption, périodicité des trousses, inactivité, heure du recalcul, rétention de l'audit,
 * signal sonore, consultation hors ligne.
 *
 * - Lecture validée (valeur invalide en base : défaut de `SETTINGS_DEFAULTS`).
 * - Écriture dans UNE transaction : seules les clés réellement modifiées sont écrites, avec une
 *   entrée d'audit `SETTINGS_UPDATED` (avant/après) ; aucune écriture ni trace si rien ne change.
 * - Les réglages qui entrent dans le calcul des alertes (paliers, fuseau, périodicité des trousses)
 *   déclenchent `alerts.recomputeAll` dans la même transaction (§6, déclencheur 2).
 */
import type { GeneralSettings } from '@gestion-stock/shared/schemas/settings';
import type { RouteBody } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import type { Tx } from '../../db/tx.js';
import type { Actor } from '../../types.js';
import { readSetting } from '../alerts/snapshot.js';
import { writeSetting } from '../users/repo.js';

export type GeneralSettingKey = keyof GeneralSettings;
export type UpdateGeneralSettings = RouteBody<'updateSettings'>;

/** Clés exposées par `GET/PATCH /settings`, dans l'ordre du schéma. */
export const GENERAL_SETTING_KEYS = [
  'cabinetName',
  'timezone',
  'expiryTiers',
  'defaultKitPeriodDays',
  'sessionIdleMinutes',
  'recomputeTime',
  'auditRetentionYears',
  'soundFeedback',
  'offlineEnabled',
] as const satisfies readonly GeneralSettingKey[];

/** Réglages utilisés par le calcul des alertes : leur modification impose un recalcul complet. */
export const ALERT_SETTING_KEYS: ReadonlySet<GeneralSettingKey> = new Set([
  'expiryTiers',
  'timezone',
  'defaultKitPeriodDays',
]);

export function readGeneralSettings(tx: Tx): GeneralSettings {
  return {
    cabinetName: readSetting(tx, 'cabinetName'),
    timezone: readSetting(tx, 'timezone'),
    expiryTiers: [...readSetting(tx, 'expiryTiers')],
    defaultKitPeriodDays: readSetting(tx, 'defaultKitPeriodDays'),
    sessionIdleMinutes: readSetting(tx, 'sessionIdleMinutes'),
    recomputeTime: readSetting(tx, 'recomputeTime'),
    auditRetentionYears: readSetting(tx, 'auditRetentionYears'),
    soundFeedback: readSetting(tx, 'soundFeedback'),
    offlineEnabled: readSetting(tx, 'offlineEnabled'),
  };
}

type Changes = Partial<Record<GeneralSettingKey, { before: unknown; after: unknown }>>;

function diff(before: GeneralSettings, input: UpdateGeneralSettings): Changes {
  const changes: Changes = {};
  for (const key of GENERAL_SETTING_KEYS) {
    const after = input[key];
    if (after === undefined) continue;
    if (JSON.stringify(after) === JSON.stringify(before[key])) continue;
    changes[key] = { before: before[key], after };
  }
  return changes;
}

/** Applique une modification partielle (déjà validée par le schéma strict de la route). */
export function updateGeneralSettings(
  deps: Pick<AppDeps, 'audit' | 'alerts' | 'clock'>,
  tx: Tx,
  actor: Actor,
  input: UpdateGeneralSettings,
  ip: string,
): GeneralSettings {
  const before = readGeneralSettings(tx);
  const changes = diff(before, input);
  const keys = Object.keys(changes) as GeneralSettingKey[];
  if (keys.length === 0) return before;

  const at = deps.clock.now().toISOString();
  for (const key of keys) writeSetting(tx, key, changes[key]?.after, at, actor.userId);

  const alertsRecomputed = keys.some((k) => ALERT_SETTING_KEYS.has(k));
  if (alertsRecomputed) deps.alerts.recomputeAll(tx);

  deps.audit.record(tx, actor, {
    action: 'SETTINGS_UPDATED',
    entityType: 'settings',
    entityId: 'general',
    ip,
    data: { changes, alertsRecomputed },
  });
  return readGeneralSettings(tx);
}
