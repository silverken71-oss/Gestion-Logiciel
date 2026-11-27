import axe from 'axe-core';

/**
 * Audit axe-core (WCAG 2.0/2.1/2.2 A et AA) d'un conteneur rendu dans jsdom.
 * Les règles dépendant du rendu réel (contraste calculé, cibles) sont vérifiées ailleurs :
 * contrastes par `tokens.test.ts`, rendu complet par l'E2E Playwright (WP11).
 */
export async function axeViolations(container: Element): Promise<string[]> {
  const result = await axe.run(container, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
    },
    rules: {
      'color-contrast': { enabled: false },
      // Fragment de page testé isolément : pas de repères ni de h1 exigés.
      region: { enabled: false },
      'page-has-heading-one': { enabled: false },
      'landmark-one-main': { enabled: false },
    },
  });
  return result.violations.map(
    (v) =>
      `${v.id} (${v.impact ?? '?'}) : ${v.help} → ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
}
