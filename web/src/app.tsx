import type { ReactElement } from 'react';
import { routes } from '@gestion-stock/shared';

/** Squelette WP0 : l'interface (design system, routeur, écrans) est livrée par WP8/WP9. */
export function App(): ReactElement {
  return (
    <main>
      <h1>Gestion du stock</h1>
      <p>Socle technique en place : {Object.keys(routes).length} routes d’API déclarées.</p>
    </main>
  );
}
