/**
 * Point d'entrée du moteur d'alertes appelé par les opérations de stock (§6).
 * WP0 livre un STUB sans effet ; WP4 le remplace par le recalcul ciblé réel
 * (`computeAlerts` + `reconcile`) SANS changer la signature.
 */
import type { Tx } from '../../db/tx.js';

export interface AlertsService {
  /** Appelé dans la transaction de chaque opération de stock, avec les produits touchés. */
  onStockChanged(tx: Tx, productIds: readonly number[]): void;
}

export function createAlertsService(): AlertsService {
  return {
    onStockChanged(_tx, _productIds) {
      // Stub WP0 : aucun recalcul.
    },
  };
}
