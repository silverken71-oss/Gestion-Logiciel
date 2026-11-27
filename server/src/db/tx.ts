/**
 * Transactions synchrones (§1) : `withTx(fn)` ouvre `BEGIN IMMEDIATE` (verrou d'écriture pris
 * d'emblée, transactions sérialisées), exécute `fn` SANS aucun `await`, puis valide.
 * Toute exception annule la transaction. Une fonction renvoyant une promesse est refusée
 * (type + contrôle à l'exécution + règle ESLint `local/no-async-in-tx`).
 */
import type { DbConnection, SqlParams, SqlValue } from './connection.js';
import { AppError } from '../errors.js';

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

/** Poignée de transaction : n'expose que des requêtes préparées paramétrées. */
export interface Tx {
  run(sql: string, params?: SqlParams): RunResult;
  get<T>(sql: string, params?: SqlParams): T | undefined;
  all<T>(sql: string, params?: SqlParams): T[];
}

/** Interdit `fn` asynchrone au niveau des types. */
type NotPromise<T> = T extends PromiseLike<unknown> ? never : T;
export type WithTx = <T>(fn: (tx: Tx) => NotPromise<T>) => T;

function bind(params: SqlParams | undefined): [] | [Record<string, SqlValue>] | SqlValue[] {
  if (params === undefined) return [];
  if (Array.isArray(params)) return [...(params as readonly SqlValue[])];
  return [params as Record<string, SqlValue>];
}

/** Lecture hors transaction (requêtes de consultation). */
export function createReader(conn: DbConnection): Tx {
  return makeHandle(conn, () => true);
}

function makeHandle(conn: DbConnection, isActive: () => boolean): Tx {
  const guard = (): void => {
    if (!isActive()) throw new Error('Poignée de transaction utilisée hors de sa transaction');
  };
  return {
    run(sql, params) {
      guard();
      const r = conn.prepare(sql).run(...(bind(params) as SqlValue[]));
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    get<T>(sql: string, params?: SqlParams) {
      guard();
      return conn.prepare(sql).get(...(bind(params) as SqlValue[])) as T | undefined;
    },
    all<T>(sql: string, params?: SqlParams) {
      guard();
      return conn.prepare(sql).all(...(bind(params) as SqlValue[])) as T[];
    },
  };
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/** Construit `withTx` lié à une connexion. */
export function createWithTx(conn: DbConnection): WithTx {
  return function withTx<T>(fn: (tx: Tx) => NotPromise<T>): T {
    if (conn.inTransaction) {
      throw new Error('Transaction imbriquée interdite : passer `tx` en paramètre');
    }
    let active = true;
    const tx = makeHandle(conn, () => active);
    conn.exec('BEGIN IMMEDIATE');
    try {
      const result = fn(tx);
      if (isThenable(result)) {
        // Le travail asynchrone s'exécuterait hors transaction : on annule.
        throw new Error('withTx : la fonction de transaction doit être synchrone');
      }
      conn.exec('COMMIT');
      return result;
    } catch (err) {
      if (conn.inTransaction) conn.exec('ROLLBACK');
      throw translateDbError(err);
    } finally {
      active = false;
    }
  };
}

/** Messages levés par les triggers `RAISE(ABORT, …)` de 0001_init.sql. */
const RAISE_CODES = {
  STOCK_INSUFFICIENT: 'STOCK_INSUFFICIENT',
  INVALID_CANCELLATION: 'INVALID_CANCELLATION',
  IMMUTABLE: 'IMMUTABLE',
  INVENTORY_CLOSED: 'INVENTORY_CLOSED',
} as const;

interface SqliteError extends Error {
  code?: string;
  errcode?: number;
}

/**
 * Traduit une erreur SQLite connue en `AppError` ; laisse passer les autres (→ 500).
 * `STOCK_DIRECT_WRITE` reste une erreur interne : elle signale un bogue, pas une action utilisateur.
 */
export function translateDbError(err: unknown): unknown {
  if (err instanceof AppError || !(err instanceof Error)) return err;
  const e = err as SqliteError;
  if (e.code !== 'ERR_SQLITE_ERROR') return err;
  const raised = RAISE_CODES[e.message as keyof typeof RAISE_CODES];
  if (raised) return AppError.of(raised, undefined, { cause: err });
  // Contrainte UNIQUE / clé primaire (SQLITE_CONSTRAINT_UNIQUE=2067, PRIMARYKEY=1555).
  if (e.errcode === 2067 || e.errcode === 1555)
    return AppError.of('CONFLICT', undefined, { cause: err });
  return err;
}
