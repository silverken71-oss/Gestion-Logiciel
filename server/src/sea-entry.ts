/**
 * Point d'entrée de l'exécutable unique (Node SEA, §1.1) : `build-sea.mjs` empaquette ce fichier
 * avec esbuild (CommonJS : pas d'attente de haut niveau). Dans un exécutable SEA, `process.argv`
 * commence par le chemin de l'exécutable puis les arguments utilisateur.
 */
import './runtime/sea-entry-flag.js';
import { main } from './main.js';

main(process.argv.slice(2), process.env).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    process.stderr.write(`Erreur fatale : ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  },
);
