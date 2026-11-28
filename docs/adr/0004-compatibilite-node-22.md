# ADR 0004 — Compatibilité Node 22.22+ en plus de Node 24

- Statut : acceptée (27/11/2026, lot WP0)
- Remplace partiellement : `02-architecture.md` §0, ligne « Runtime » (« Node 22 refusé »)

## Contexte

Le document d'architecture retient Node.js 24 LTS et refuse Node 22 (fin de vie 04/2027).
Les postes de développement et une partie de l'outillage actuel disposent de Node 22.23 ; le client
demande que le code fonctionne sur 22 et 24. Toutes les briques utilisées par le socle sont
disponibles depuis Node 22.22 : `node:sqlite` (sans option `--experimental-sqlite`),
`crypto.hkdfSync`, `crypto.scrypt`, AES-256-GCM, `fetch`, `sea.getAsset`.

## Décision

- `engines.node` = `>=22.22` dans tous les `package.json` ; `engine-strict=true` dans `.npmrc`.
- La CI exécute lint, types et tests sur **Node 22 et Node 24**, sous Linux, Windows et macOS.
- Le code n'utilise aucune API propre à Node 24 sans détection et repli. `node:sqlite` reste marqué
  « expérimental » sur Node 22 (avertissement au démarrage) : son usage est confiné à
  `server/src/db/connection.ts`, ce qui permet une bascule de pilote sans toucher aux modules.
- **Les binaires distribués (SEA, WP10) restent construits avec Node 24 LTS**, conformément au §1.1 :
  Node 22 est un runtime de développement et de compatibilité, pas une cible de distribution.

## Conséquences

- Aucun changement fonctionnel ; la matrice CI double (6 combinaisons).
- Avant la fin de vie de Node 22 (04/2027), relever `engines` à `>=24` et retirer 22 de la CI.
- Le plancher 22.22 vient de React Router 8 (`engines.node >=22.22.0`).
- Les types `@types/node` sont épinglés sur la ligne 22 (plus petit dénominateur commun).
