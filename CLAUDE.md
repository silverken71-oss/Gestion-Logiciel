# Gestion du stock — consignes pour Claude

Logiciel libre (AGPL-3.0) de gestion des stocks pour cabinets médicaux : monorepo npm
`shared/` (contrats zod, domaine pur), `server/` (Fastify 5 + node:sqlite), `web/` (React 19 + Vite),
`desktop/` (application Electron), `e2e/` (Playwright), `packaging/` (exécutable SEA, installateurs). Docs de référence :
`docs/01-besoins.md` (exigences + décisions client §8), `docs/02-architecture.md`, `docs/adr/`,
`docs/securite/` (rapports red team).

## Économiser le contexte : graphe du code (graphify)

Avant d'explorer le code, interroger le graphe au lieu de lire/grep de nombreux fichiers :

```bash
uv tool install "graphifyy[sql]"   # une fois par session cloud (conteneur neuf)
graphify update .                  # (re)construit graphify-out/ en ~15 s, local, sans LLM
graphify query "question en langage naturel"   # réponse bornée (~2000 jetons)
graphify explain "createStockService"          # un symbole et ses voisins
graphify path "registerRoute" "withTx"         # chemin entre deux éléments
graphify affected "alert-rules.ts"             # impact d'une modification
```

`graphify-out/GRAPH_REPORT.md` résume l'architecture (nœuds centraux, communautés).
`graphify-out/` est ignoré par git ; relancer `graphify update .` après des changements de code.

## Commandes

- `npm ci` puis `npm run lint && npm run typecheck && npm test` (obligatoires avant tout commit) ; `npm run build`.
- Application de bureau (`desktop/`, ADR 0080) : `npm run desktop:dev` ; installateur de la plateforme
  courante : `npm run desktop:dist` ; test de démarrage : `xvfb-run -a npm run desktop:smoke`
  (options `-- --secondaire`, `-- --ca-etrangere`, ou chemin d'un exécutable empaqueté). Binaire
  Electron : `npm run electron:install -w desktop` (scripts npm désactivés par `.npmrc`).
- E2E : `GS_E2E_CHROMIUM=$(ls -d /opt/pw-browsers/chromium-*/chrome-linux64/chrome | head -1) npm run e2e:offline`.
- Serveur de dev : voir README « Démarrer en développement » (GS_DATA_DIR temporaire).

## Règles

- Contrat d'API : `shared/src/contracts/routes.ts` ; toute route doit avoir un handler (le serveur refuse de démarrer sinon).
- Aucune donnée patient. Sécurité OWASP ASVS L2 : requêtes paramétrées, validation zod, contrôle d'accès serveur, audit.
- Aucune nouvelle dépendance de production sans ADR ; versions exactes ; Node >= 22.22.
- Textes de l'interface et docs en français ; commits conventionnels en français.
- `main` évolue par demandes de fusion ; travailler sur une branche `claude/*`.
