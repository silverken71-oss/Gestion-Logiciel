import { describe, expect, it } from 'vitest';
import { routes, type AnyRouteDef } from '@gestion-stock/shared';
import { FilePayload } from '@gestion-stock/shared/schemas/common';
import { ROUTE_TABLE, type RouteEntry } from './route-table.js';

describe('ROUTE_TABLE (table légère du client)', () => {
  const entries = Object.entries(routes) as Array<[keyof typeof routes, AnyRouteDef]>;

  it('contient exactement les routes du contrat', () => {
    expect(Object.keys(ROUTE_TABLE).sort()).toEqual(Object.keys(routes).sort());
  });

  it.each(entries)('%s : méthode, chemin, accès et corps identiques au contrat', (name, def) => {
    const entry: RouteEntry = ROUTE_TABLE[name];
    expect(entry.method).toBe(def.method);
    expect(entry.path).toBe(def.path);
    expect(entry.access).toBe(def.access);
    expect(entry.bodyKind ?? 'json').toBe(def.bodyKind ?? 'json');
    expect(entry.file === true).toBe(def.response === FilePayload);
  });
});
