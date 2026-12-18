/**
 * Constantes fixées à la construction par esbuild (`scripts/build.mjs`, option `define`).
 *  - `__GS_TEST_HOOKS__` : crochets du test de démarrage (`GS_DESKTOP_SMOKE*`). `false` dans les
 *    paquets livrés : le code correspondant est éliminé du bundle (RT3-04).
 *  - `__GS_SERVER_SHA256__` : SHA-256 de l'exécutable serveur embarqué, vérifié avant chaque
 *    lancement (RT3-07) ; chaîne vide si l'exécutable n'existait pas à la construction.
 *  - `__GS_UPDATE_PUBLIC_KEY__` : contenu de `packaging/cle-mise-a-jour.pub` (clé publique de
 *    signature des mises à jour, ADR 0081) ; sans clé, la recherche est désactivée.
 */
declare const __GS_TEST_HOOKS__: boolean;
declare const __GS_SERVER_SHA256__: string;
declare const __GS_UPDATE_PUBLIC_KEY__: string;
