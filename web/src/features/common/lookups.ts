import { useMemo } from 'react';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApiQuery, type QueryState } from '../../api/use-query.js';
import type { SelectOption } from '../../design/components/Select.js';

export const LOCATION_TYPE_LABELS = {
  salle_soin: 'Salle de soin',
  reserve: 'Réserve',
  frigo: 'Réfrigérateur',
  trousse_urgence: 'Trousse d’urgence',
  trousse_visite: 'Trousse de visite',
  autre: 'Autre',
} as const;

export const MOVEMENT_TYPE_LABELS = {
  ENTREE: 'Entrée',
  SORTIE: 'Sortie',
  TRANSFERT: 'Transfert',
  REGULARISATION: 'Régularisation',
  ANNULATION: 'Annulation',
} as const;

export const REASON_LABELS = {
  SOIN: 'Soin',
  PERIME: 'Périmé',
  CASSE: 'Casse',
  PERTE: 'Perte',
  DON: 'Don',
  AUTRE: 'Autre',
  INVENTAIRE: 'Inventaire',
  CORRECTION: 'Correction',
  CONTROLE_TROUSSE: 'Contrôle de trousse',
} as const;

export const STATE_FILTER_LABELS = {
  OK: 'En stock',
  STOCK_BAS: 'Stock bas',
  RUPTURE: 'Rupture',
  PEREMPTION_PROCHE: 'Péremption proche',
  PERIME: 'Périmé',
} as const;

export type LocationItem = RouteResponse<'listLocations'>[number];
export type CategoryItem = RouteResponse<'listCategories'>[number];

export function useLocations(includeArchived = false): QueryState<LocationItem[]> {
  return useApiQuery('listLocations', { query: { includeArchived } });
}

export function useCategories(): QueryState<CategoryItem[]> {
  return useApiQuery('listCategories');
}

export function locationOptions(
  locations: readonly LocationItem[] | undefined,
  filter: (l: LocationItem) => boolean = () => true,
): SelectOption[] {
  return (locations ?? [])
    .filter((l) => !l.isArchived && filter(l))
    .map((l) => ({ value: String(l.id), label: l.name }));
}

export function useLocationOptions(): {
  options: SelectOption[];
  locations: LocationItem[];
  query: QueryState<LocationItem[]>;
} {
  const query = useLocations();
  const locations = useMemo(() => query.data ?? [], [query.data]);
  const options = useMemo(() => locationOptions(locations), [locations]);
  return { options, locations, query };
}
