import type { z } from 'zod';
import { KIT_LOCATION_TYPES, type LocationType } from '@gestion-stock/shared';
import type {
  CreateLocationInput,
  Location,
  LocationListQuery,
  UpdateLocationInput,
} from '@gestion-stock/shared/schemas/locations';
import type { AppDeps } from '../../app.js';
import type { Tx } from '../../db/tx.js';
import { AppError } from '../../errors.js';
import type { Actor } from '../../types.js';
import { daysBetween, defaultKitPeriodDays, localToday } from '../products/support.js';

interface Row {
  id: number;
  name: string;
  type: LocationType;
  check_period_days: number | null;
  is_archived: number;
  created_at: string;
  last_check_at: string | null;
}

const SELECT = `SELECT l.id, l.name, l.type, l.check_period_days, l.is_archived, l.created_at,
  (SELECT MAX(k.checked_at) FROM kit_checks k WHERE k.location_id = l.id) AS last_check_at
  FROM locations l`;

const SELECT_ONE = `${SELECT} WHERE l.id = ?`;
const SELECT_ACTIVE = `${SELECT} WHERE l.is_archived = 0 ORDER BY l.name COLLATE NOCASE`;
const SELECT_ALL = `${SELECT} ORDER BY l.name COLLATE NOCASE`;
const isKit = (t: string): boolean => (KIT_LOCATION_TYPES as readonly string[]).includes(t);

export function createLocationsService(deps: AppDeps) {
  function view(tx: Tx, r: Row, today: string, defaultPeriod: number): Location {
    let overdue: number | null = null;
    if (isKit(r.type)) {
      const ref = (r.last_check_at ?? r.created_at).slice(0, 10);
      const period = r.check_period_days ?? defaultPeriod;
      overdue = Math.max(0, daysBetween(ref, today) - period);
    }
    void tx;
    return {
      id: r.id,
      name: r.name,
      type: r.type,
      checkPeriodDays: r.check_period_days,
      isArchived: r.is_archived === 1,
      lastCheckAt: r.last_check_at,
      checkOverdueDays: overdue,
    };
  }

  function getOne(tx: Tx, id: number): Location {
    const r = tx.get<Row>(SELECT_ONE, [id]);
    if (!r) throw AppError.of('NOT_FOUND');
    return view(tx, r, localToday(tx, deps.clock), defaultKitPeriodDays(tx));
  }

  return {
    list(query: z.output<typeof LocationListQuery>): Location[] {
      const tx = deps.read;
      const today = localToday(tx, deps.clock);
      const period = defaultKitPeriodDays(tx);
      const rows = tx.all<Row>(query.includeArchived ? SELECT_ALL : SELECT_ACTIVE);
      return rows.map((r) => view(tx, r, today, period));
    },

    create(actor: Actor, input: z.output<typeof CreateLocationInput>, ip: string): Location {
      return deps.withTx((tx) => {
        const id = tx.run(
          'INSERT INTO locations (name, type, check_period_days, created_at) VALUES (?, ?, ?, ?)',
          [input.name, input.type, input.checkPeriodDays ?? null, deps.clock.now().toISOString()],
        ).lastInsertRowid;
        const created = getOne(tx, id);
        deps.audit.record(tx, actor, {
          action: 'LOCATION_CREATED',
          entityType: 'location',
          entityId: id,
          ip,
          data: {
            after: {
              name: created.name,
              type: created.type,
              checkPeriodDays: created.checkPeriodDays,
            },
          },
        });
        return created;
      });
    },

    update(
      actor: Actor,
      id: number,
      input: z.output<typeof UpdateLocationInput>,
      ip: string,
    ): Location {
      return deps.withTx((tx) => {
        const before = getOne(tx, id);
        const type = input.type ?? before.type;
        let period =
          input.checkPeriodDays === undefined ? before.checkPeriodDays : input.checkPeriodDays;
        if (!isKit(type)) {
          if (input.checkPeriodDays != null) {
            throw AppError.of('VALIDATION_ERROR', undefined, {
              fields: { checkPeriodDays: 'Périodicité réservée aux trousses' },
            });
          }
          period = null;
        }
        const archived = input.isArchived ?? before.isArchived;
        if (archived && !before.isArchived) {
          const stock = tx.get<{ n: number }>(
            'SELECT COUNT(*) AS n FROM stock_lines WHERE location_id = ? AND quantity > 0',
            [id],
          );
          if ((stock?.n ?? 0) > 0) {
            throw AppError.of('CONFLICT', undefined, {
              message: 'Cet emplacement contient encore du stock : videz-le avant de l’archiver.',
            });
          }
        }
        tx.run(
          'UPDATE locations SET name = ?, type = ?, check_period_days = ?, is_archived = ? WHERE id = ?',
          [input.name ?? before.name, type, period, archived ? 1 : 0, id],
        );
        const after = getOne(tx, id);
        const pick = (l: Location): Record<string, unknown> => ({
          name: l.name,
          type: l.type,
          checkPeriodDays: l.checkPeriodDays,
          isArchived: l.isArchived,
        });
        deps.audit.record(tx, actor, {
          action: 'LOCATION_UPDATED',
          entityType: 'location',
          entityId: id,
          ip,
          data: { before: pick(before), after: pick(after) },
        });
        return after;
      });
    },
  };
}
