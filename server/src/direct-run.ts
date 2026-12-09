/**
 * Le module est-il lancé directement (`node main.ts`) ? Jamais dans l'exécutable unique (SEA) :
 * `sea-entry.ts` y appelle `main()` lui-même, et `process.argv[1]` comme `import.meta.url` y
 * désignent l'exécutable, ce qui démarrait autrefois `main()` DEUX fois dans le même processus
 * (deux CA créées au premier lancement : celle du fichier pouvait différer de celle servie).
 */
import { isSea } from 'node:sea';
import { pathToFileURL } from 'node:url';

export function isDirectRun(moduleUrl: string): boolean {
  if (isSea()) return false;
  const script = process.argv[1];
  return Boolean(script) && moduleUrl === pathToFileURL(script!).href;
}
