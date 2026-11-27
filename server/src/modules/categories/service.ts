import type { z } from 'zod';
import type {
  Category,
  CreateCategoryInput,
  UpdateCategoryInput,
} from '@gestion-stock/shared/schemas/catalog';
import type { AppDeps } from '../../app.js';
import type { Tx } from '../../db/tx.js';
import { AppError } from '../../errors.js';
import type { Actor } from '../../types.js';

interface Row {
  id: number;
  name: string;
  default_tracks_lot: number;
  default_expiry_required: number;
  is_archived: number;
}

function toCategory(r: Row): Category {
  return {
    id: r.id,
    name: r.name,
    defaultTracksLot: r.default_tracks_lot === 1,
    defaultExpiryRequired: r.default_expiry_required === 1,
    isArchived: r.is_archived === 1,
  };
}

const COLS = 'id, name, default_tracks_lot, default_expiry_required, is_archived';
const SELECT_ONE = `SELECT ${COLS} FROM categories WHERE id = ?`;
const SELECT_ALL = `SELECT ${COLS} FROM categories ORDER BY name COLLATE NOCASE`;
const flag = (v: boolean): number => (v ? 1 : 0);

export function createCategoriesService(deps: AppDeps) {
  const get = (tx: Tx, id: number): Row | undefined => tx.get<Row>(SELECT_ONE, [id]);

  return {
    list(): Category[] {
      return deps.read.all<Row>(SELECT_ALL).map(toCategory);
    },

    create(actor: Actor, input: z.output<typeof CreateCategoryInput>, ip: string): Category {
      return deps.withTx((tx) => {
        const id = tx.run(
          `INSERT INTO categories (name, default_tracks_lot, default_expiry_required, created_at)
           VALUES (?, ?, ?, ?)`,
          [
            input.name,
            flag(input.defaultTracksLot),
            flag(input.defaultExpiryRequired),
            deps.clock.now().toISOString(),
          ],
        ).lastInsertRowid;
        const created = toCategory(get(tx, id) as Row);
        deps.audit.record(tx, actor, {
          action: 'CATEGORY_CREATED',
          entityType: 'category',
          entityId: id,
          ip,
          data: { after: created },
        });
        return created;
      });
    },

    update(
      actor: Actor,
      id: number,
      input: z.output<typeof UpdateCategoryInput>,
      ip: string,
    ): Category {
      return deps.withTx((tx) => {
        const before = get(tx, id);
        if (!before) throw AppError.of('NOT_FOUND');
        tx.run(
          `UPDATE categories SET name = ?, default_tracks_lot = ?, default_expiry_required = ?, is_archived = ?
           WHERE id = ?`,
          [
            input.name ?? before.name,
            input.defaultTracksLot === undefined
              ? before.default_tracks_lot
              : flag(input.defaultTracksLot),
            input.defaultExpiryRequired === undefined
              ? before.default_expiry_required
              : flag(input.defaultExpiryRequired),
            input.isArchived === undefined ? before.is_archived : flag(input.isArchived),
            id,
          ],
        );
        const after = toCategory(get(tx, id) as Row);
        deps.audit.record(tx, actor, {
          action: 'CATEGORY_UPDATED',
          entityType: 'category',
          entityId: id,
          ip,
          data: { before: toCategory(before), after },
        });
        return after;
      });
    },
  };
}
