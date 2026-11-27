/**
 * Opérations de stock (§3 « Règles d'intégrité », §4.2, EF-32 à EF-39, EF-65).
 *
 * - Chaque opération s'exécute dans UNE transaction `withTx` (BEGIN IMMEDIATE : opérations
 *   sérialisées, pas d'entrelacement possible entre deux sorties concurrentes).
 * - Toute écriture de stock passe par `INSERT INTO movements` ; les triggers garantissent
 *   « jamais de stock négatif » même si un contrôle applicatif était contourné.
 * - Idempotence (§4.1) : rejouer un `operationId` par le même utilisateur renvoie le résultat
 *   existant (`replayed: true` → 200) ; par un autre utilisateur ou pour une autre opération → 409.
 * - `alerts.onStockChanged(tx, produits)` est appelé dans la transaction de chaque opération.
 */
import { randomUUID } from 'node:crypto';
import type { ExitReason, MovementType } from '@gestion-stock/shared';
import type { OperationResult } from '@gestion-stock/shared/schemas/stock';
import {
  allocateFefo,
  isExpired,
  isFefoOverride,
  fefoCandidates,
} from '@gestion-stock/shared/domain/fefo';
import type { z } from 'zod';
import type {
  AdjustmentInput,
  EntriesInput,
  ExitInput,
  TransferInput,
} from '@gestion-stock/shared/schemas/stock';
import type { AppDeps } from '../../app.js';
import type { Tx } from '../../db/tx.js';
import { AppError } from '../../errors.js';
import type { Actor } from '../../types.js';
import { cabinetTimezone, localDate, localMidnightUtc } from './dates.js';
import {
  findOrCreateLot,
  getLot,
  insertMovement,
  lotsAtLocation,
  movementsByOperation,
  requireLocation,
  requireLot,
  requireProduct,
  stockQty,
  type LocationRow,
  type NewMovement,
} from './repo.js';

export interface OperationOutcome {
  result: OperationResult;
  /** Vrai si l'opération avait déjà été enregistrée (rejeu idempotent). */
  replayed: boolean;
}

const MAX_QTY = 1_000_000;
const CANCEL_WINDOW_MS = 24 * 3_600_000;
/** Motifs de consommation pour lesquels le choix manuel d'un lot non FEFO est une dérogation. */
const FEFO_CHECKED_REASONS: ReadonlySet<ExitReason> = new Set(['SOIN', 'DON', 'AUTRE']);
const HALF_DAY_MS = 12 * 3_600_000;

function invalid(field: string, message: string, details?: Record<string, unknown>): AppError {
  return AppError.of('VALIDATION_ERROR', details, { fields: { [field]: message } });
}

function requireActiveLocation(tx: Tx, id: number, field: string): LocationRow {
  const loc = requireLocation(tx, id, field);
  if (loc.is_archived === 1) throw invalid(field, 'Emplacement archivé');
  return loc;
}

/** Contexte temporel d'une opération : instant courant et date locale du cabinet. */
export function timeContext(
  deps: Pick<AppDeps, 'clock'>,
  tx: Tx,
): { now: string; today: string; tz: string } {
  const nowDate = deps.clock.now();
  const tz = cabinetTimezone(tx);
  return { now: nowDate.toISOString(), today: localDate(nowDate, tz), tz };
}

/**
 * Rejeu idempotent : résultat existant si `operationId` déjà utilisé par le même utilisateur
 * pour le même type d'opération ; 409 sinon.
 */
export function replayOperation(
  tx: Tx,
  operationId: string,
  actor: Actor,
  type: MovementType,
): OperationResult | null {
  const first = tx.get<{ user_id: number; type: MovementType }>(
    'SELECT user_id, type FROM movements WHERE operation_id = ? ORDER BY line_no LIMIT 1',
    [operationId],
  );
  if (!first) return null;
  if (first.user_id !== actor.userId || first.type !== type)
    throw AppError.of('OPERATION_ID_CONFLICT');
  return { operationId, movements: movementsByOperation(tx, operationId) };
}

function productIdsOfLots(tx: Tx, lotIds: readonly number[]): number[] {
  const ids = new Set<number>();
  for (const lotId of lotIds) {
    const lot = getLot(tx, lotId);
    if (lot) ids.add(lot.product_id);
  }
  return [...ids];
}

export function createStockService(deps: AppDeps) {
  const { withTx, audit, alerts } = deps;

  /** Insère les mouvements, déclenche les alertes, audite ; renvoie le résultat. */
  function commit(
    tx: Tx,
    actor: Actor,
    ip: string,
    operationId: string,
    kind: MovementType,
    movements: readonly NewMovement[],
    extra: Record<string, unknown> = {},
  ): OperationResult {
    const ids = movements.map((m) => insertMovement(tx, m));
    alerts.onStockChanged(
      tx,
      productIdsOfLots(
        tx,
        movements.map((m) => m.lotId),
      ),
    );
    audit.record(tx, actor, {
      action: 'STOCK_OPERATION',
      entityType: 'operation',
      entityId: operationId,
      ip,
      data: {
        kind,
        movementIds: ids,
        lines: movements.map((m) => ({
          lotId: m.lotId,
          from: m.from,
          to: m.to,
          quantity: m.quantity,
          reason: m.reason,
          fefoOverride: m.fefoOverride === true,
        })),
        ...extra,
      },
    });
    return { operationId, movements: movementsByOperation(tx, operationId) };
  }

  function checkStock(tx: Tx, lotId: number, locationId: number, quantity: number): void {
    const available = stockQty(tx, lotId, locationId);
    if (available < quantity) throw AppError.of('STOCK_INSUFFICIENT', { available });
  }

  return {
    /** Entrée multi-lignes (EF-32, EF-39) : toutes les lignes ou aucune. */
    createEntries(
      actor: Actor,
      input: z.output<typeof EntriesInput>,
      ip: string,
    ): OperationOutcome {
      return withTx((tx) => {
        const existing = replayOperation(tx, input.operationId, actor, 'ENTREE');
        if (existing) return { result: existing, replayed: true };
        const { now, today, tz } = timeContext(deps, tx);

        const coldLines: number[] = [];
        const prepared = input.lines.map((line, i) => {
          const f = (k: string): string => `lines.${i}.${k}`;
          const product = requireProduct(tx, line.productId, f('productId'));
          if (product.is_archived === 1) throw invalid(f('productId'), 'Produit archivé');
          const location = requireActiveLocation(tx, line.locationId, f('locationId'));
          const lotNumber = line.lotNumber ?? '';
          const expiryDate = line.expiryDate ?? null;
          if (product.tracks_lot === 1 && lotNumber === '')
            throw AppError.of(
              'LOT_REQUIRED',
              { line: i },
              { fields: { [f('lotNumber')]: 'Numéro de lot obligatoire' } },
            );
          if (product.expiry_required === 1 && expiryDate === null)
            throw AppError.of(
              'EXPIRY_REQUIRED',
              { line: i },
              { fields: { [f('expiryDate')]: 'Date de péremption obligatoire' } },
            );
          const quantity = line.unit === 'pack' ? line.quantity * product.pack_size : line.quantity;
          if (quantity > MAX_QTY) throw invalid(f('quantity'), `Quantité maximale : ${MAX_QTY}`);
          if (line.receivedAt !== undefined && line.receivedAt > today)
            throw invalid(f('receivedAt'), 'La date de réception ne peut pas être dans le futur');
          if (
            product.cold_chain === 1 &&
            location.type !== 'frigo' &&
            line.confirmColdChain !== true
          )
            coldLines.push(i);
          const occurredAt =
            line.receivedAt === undefined || line.receivedAt === today
              ? now
              : new Date(
                  Date.parse(localMidnightUtc(line.receivedAt, tz)) + HALF_DAY_MS,
                ).toISOString();
          return { line, product, location, lotNumber, expiryDate, quantity, occurredAt };
        });
        // EF-65 : avertissement bloquant, à confirmer ligne par ligne.
        if (coldLines.length > 0)
          throw AppError.of('COLD_CHAIN_CONFIRMATION_REQUIRED', { lines: coldLines });

        const movements = prepared.map((p, i): NewMovement => {
          const lot = findOrCreateLot(
            tx,
            p.product.id,
            p.lotNumber,
            p.expiryDate,
            p.occurredAt,
            now,
          );
          return {
            operationId: input.operationId,
            lineNo: i + 1,
            type: 'ENTREE',
            lotId: lot.id,
            from: null,
            to: p.location.id,
            quantity: p.quantity,
            reason: null,
            note: p.line.note ?? null,
            userId: actor.userId,
            occurredAt: p.occurredAt,
            createdAt: now,
          };
        });
        const coldConfirmed = prepared
          .map((p, i) => (p.product.cold_chain === 1 && p.location.type !== 'frigo' ? i : -1))
          .filter((i) => i >= 0);
        return {
          result: commit(tx, actor, ip, input.operationId, 'ENTREE', movements, {
            ...(coldConfirmed.length ? { coldChainConfirmedLines: coldConfirmed } : {}),
          }),
          replayed: false,
        };
      });
    },

    /** Sortie (EF-33, EF-35, EF-36) : FEFO multi-lots, ou lot imposé (dérogation confirmée). */
    createExit(actor: Actor, input: z.output<typeof ExitInput>, ip: string): OperationOutcome {
      return withTx((tx) => {
        const existing = replayOperation(tx, input.operationId, actor, 'SORTIE');
        if (existing) return { result: existing, replayed: true };
        const { now, today } = timeContext(deps, tx);
        const product = requireProduct(tx, input.productId);
        const location = requireLocation(tx, input.locationId);
        const lots = lotsAtLocation(tx, product.id, location.id);

        const base = {
          operationId: input.operationId,
          type: 'SORTIE' as const,
          from: location.id,
          to: null,
          reason: input.reason,
          note: input.note ?? null,
          userId: actor.userId,
          occurredAt: now,
          createdAt: now,
        };

        let movements: NewMovement[];
        let override = false;
        if (input.lotId !== undefined) {
          const lot = requireLot(tx, input.lotId);
          if (lot.product_id !== product.id)
            throw invalid('lotId', 'Ce lot n’appartient pas au produit');
          const expired = isExpired(lot.expiry_date, today);
          if (expired && input.reason !== 'PERIME')
            throw invalid('reason', 'Lot périmé : seule une sortie motif « Périmé » est possible');
          checkStock(tx, lot.id, location.id, input.quantity);
          override =
            !expired &&
            FEFO_CHECKED_REASONS.has(input.reason) &&
            isFefoOverride(lots, lot.id, today);
          if (override && input.confirmFefoOverride !== true) {
            const suggested = fefoCandidates(lots, today)[0];
            throw AppError.of('FEFO_OVERRIDE_CONFIRMATION_REQUIRED', {
              suggestedLotId: suggested?.lotId,
              suggestedExpiryDate: suggested?.expiryDate,
            });
          }
          movements = [
            { ...base, lineNo: 1, lotId: lot.id, quantity: input.quantity, fefoOverride: override },
          ];
        } else {
          const mode = input.reason === 'PERIME' ? 'expired' : 'usable';
          const alloc = allocateFefo(lots, input.quantity, today, mode);
          if (alloc.shortfall > 0)
            throw AppError.of('STOCK_INSUFFICIENT', {
              available: alloc.available,
              ...(mode === 'expired' ? { expiredOnly: true } : {}),
            });
          movements = alloc.allocation.map((a, i) => ({
            ...base,
            lineNo: i + 1,
            lotId: a.lotId,
            quantity: a.quantity,
          }));
        }
        return {
          result: commit(tx, actor, ip, input.operationId, 'SORTIE', movements, {
            productId: product.id,
            fefo: input.lotId === undefined,
          }),
          replayed: false,
        };
      });
    },

    /** Transfert (EF-34) : lot et péremption conservés, un seul mouvement atomique. */
    createTransfer(
      actor: Actor,
      input: z.output<typeof TransferInput>,
      ip: string,
    ): OperationOutcome {
      return withTx((tx) => {
        const existing = replayOperation(tx, input.operationId, actor, 'TRANSFERT');
        if (existing) return { result: existing, replayed: true };
        const { now } = timeContext(deps, tx);
        const lot = requireLot(tx, input.lotId);
        const from = requireLocation(tx, input.fromLocationId, 'fromLocationId');
        const to = requireActiveLocation(tx, input.toLocationId, 'toLocationId');
        const product = requireProduct(tx, lot.product_id);
        if (product.cold_chain === 1 && to.type !== 'frigo' && input.confirmColdChain !== true)
          throw AppError.of('COLD_CHAIN_CONFIRMATION_REQUIRED', { lines: [0] });
        checkStock(tx, lot.id, from.id, input.quantity);
        const movement: NewMovement = {
          operationId: input.operationId,
          lineNo: 1,
          type: 'TRANSFERT',
          lotId: lot.id,
          from: from.id,
          to: to.id,
          quantity: input.quantity,
          reason: null,
          note: input.note ?? null,
          userId: actor.userId,
          occurredAt: now,
          createdAt: now,
        };
        return {
          result: commit(tx, actor, ip, input.operationId, 'TRANSFERT', [movement]),
          replayed: false,
        };
      });
    },

    /** Régularisation admin (motif CORRECTION) : le stock de la ligne devient `newQuantity`. */
    createAdjustment(
      actor: Actor,
      input: z.output<typeof AdjustmentInput>,
      ip: string,
    ): OperationOutcome {
      return withTx((tx) => {
        const existing = replayOperation(tx, input.operationId, actor, 'REGULARISATION');
        if (existing) return { result: existing, replayed: true };
        const { now } = timeContext(deps, tx);
        const lot = requireLot(tx, input.lotId);
        const location = requireLocation(tx, input.locationId);
        const current = stockQty(tx, lot.id, location.id);
        const diff = input.newQuantity - current;
        if (diff === 0)
          throw invalid('newQuantity', 'Quantité identique au stock actuel', { current });
        const movement: NewMovement = {
          operationId: input.operationId,
          lineNo: 1,
          type: 'REGULARISATION',
          lotId: lot.id,
          from: diff < 0 ? location.id : null,
          to: diff > 0 ? location.id : null,
          quantity: Math.abs(diff),
          reason: 'CORRECTION',
          note: input.note,
          userId: actor.userId,
          occurredAt: now,
          createdAt: now,
        };
        return {
          result: commit(tx, actor, ip, input.operationId, 'REGULARISATION', [movement], {
            before: current,
            after: input.newQuantity,
          }),
          replayed: false,
        };
      });
    },

    /**
     * Annulation par mouvement inverse tracé (EF-37) : auteur dans les 24 h, sinon admin.
     * Un mouvement n'est annulé qu'une fois (contrainte UNIQUE) ; une annulation ne s'annule pas.
     */
    cancelMovement(actor: Actor, movementId: number, note: string, ip: string): OperationResult {
      return withTx((tx) => {
        const { now } = timeContext(deps, tx);
        const orig = tx.get<{
          id: number;
          type: MovementType;
          lot_id: number;
          from_location_id: number | null;
          to_location_id: number | null;
          quantity: number;
          user_id: number;
          created_at: string;
        }>(
          `SELECT id, type, lot_id, from_location_id, to_location_id, quantity, user_id, created_at
             FROM movements WHERE id = ?`,
          [movementId],
        );
        if (!orig) throw AppError.of('NOT_FOUND', { entity: 'movement' });
        const isAuthorRecent =
          orig.user_id === actor.userId &&
          Date.parse(now) - Date.parse(orig.created_at) < CANCEL_WINDOW_MS;
        if (actor.role !== 'admin' && !isAuthorRecent) throw AppError.of('FORBIDDEN');
        if (orig.type === 'ANNULATION') throw AppError.of('INVALID_CANCELLATION');
        if (tx.get('SELECT 1 AS x FROM movements WHERE cancels_movement_id = ?', [orig.id]))
          throw AppError.of('ALREADY_CANCELLED');
        if (orig.to_location_id !== null)
          checkStock(tx, orig.lot_id, orig.to_location_id, orig.quantity);

        const operationId = randomUUID();
        const movement: NewMovement = {
          operationId,
          lineNo: 1,
          type: 'ANNULATION',
          lotId: orig.lot_id,
          from: orig.to_location_id,
          to: orig.from_location_id,
          quantity: orig.quantity,
          reason: null,
          note,
          cancels: orig.id,
          userId: actor.userId,
          occurredAt: now,
          createdAt: now,
        };
        const newId = insertMovement(tx, movement);
        alerts.onStockChanged(tx, productIdsOfLots(tx, [orig.lot_id]));
        audit.record(tx, actor, {
          action: 'MOVEMENT_CANCELLED',
          entityType: 'movement',
          entityId: orig.id,
          ip,
          data: {
            cancelledMovementId: orig.id,
            cancellationMovementId: newId,
            type: orig.type,
            quantity: orig.quantity,
          },
        });
        return { operationId, movements: movementsByOperation(tx, operationId) };
      });
    },
  };
}

export type StockService = ReturnType<typeof createStockService>;
