/**
 * Marqueur « point d'entrée explicite » (exécutable SEA).
 *
 * Dans l'exécutable unique, `import.meta.url` vaut l'URL du binaire et `process.argv[1]` aussi :
 * les gardes « exécuté directement » de `main.ts` et `cli.ts` se déclencheraient alors en plus de
 * `sea-entry.ts` (double démarrage, message d'usage parasite). `sea-entry.ts` importe ce module en
 * premier pour désactiver ces gardes.
 */
const KEY = Symbol.for('gestion-stock.explicit-entry');

export function markExplicitEntry(): void {
  (globalThis as Record<symbol, unknown>)[KEY] = true;
}

export function hasExplicitEntry(): boolean {
  return (globalThis as Record<symbol, unknown>)[KEY] === true;
}
