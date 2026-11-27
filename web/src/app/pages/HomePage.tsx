import type { ReactElement } from 'react';
import { BigAction } from '../../design/components/BigAction.js';
import { PageHeader } from '../../design/components/Card.js';
import { useCurrentUser } from '../../session/session-context.js';
import { usePageTitle } from '../page-title.js';
import styles from './HomePage.module.css';

/**
 * Accueil provisoire : gros boutons d'action. Le tableau de bord complet (§7.1 des besoins)
 * est livré par WP9 dans `features/dashboard` et remplace cette page dans le routeur.
 */
export function HomePage(): ReactElement {
  const me = useCurrentUser();
  usePageTitle('Accueil');
  return (
    <>
      <PageHeader title={`Bonjour ${me.user.displayName}`} intro="Que souhaitez-vous faire ?" />
      <div className={styles.actions}>
        <BigAction
          to="/entree"
          icon="arrow-in"
          tone="in"
          label="Entrée de stock"
          description="Réceptionner une livraison"
        />
        <BigAction
          to="/sortie"
          icon="arrow-out"
          tone="out"
          label="Sortie de stock"
          description="Soin, casse, périmé"
        />
        <BigAction to="/scanner" icon="scan" label="Scanner" description="Lire un code-barres" />
        <BigAction
          to="/inventaires"
          icon="clipboard"
          tone="neutral"
          label="Inventaire"
          description="Compter un emplacement"
        />
      </div>
    </>
  );
}
