# Gestion des stocks d'un cabinet médical

Logiciel libre (AGPL-3.0-or-later) de gestion des stocks pour cabinet médical : produits, lots et
péremptions, emplacements et trousses, alertes, inventaires, exports. Il s'installe sur un PC du
cabinet et s'utilise depuis un navigateur sur le réseau local, **sans Internet** et **sans aucune
donnée patient**.

> État : socle technique (lot WP0). Les fonctions métier arrivent avec les lots suivants.

## Documentation

- [Cahier des besoins](docs/01-besoins.md)
- [Architecture (contrat de développement)](docs/02-architecture.md)
- [Décisions d'architecture (ADR)](docs/adr/README.md)
- [Politique de sécurité](SECURITY.md)

## Développement

Prérequis : Node.js 22.13+ ou 24 (voir ADR 0004), npm 10+.

```sh
npm ci            # installe exactement le package-lock.json (scripts d'installation désactivés)
npm run lint      # ESLint (règles de sécurité) + Prettier
npm run typecheck # TypeScript strict sur tous les paquets
npm test          # Vitest (shared, server)
```

Organisation (npm workspaces) :

| Dossier   | Contenu                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------- |
| `shared/` | code pur partagé : contrats d'API (`contracts/routes.ts`), schémas zod, parseur de codes-barres |
| `server/` | serveur Fastify, base SQLite (`node:sqlite`), cryptographie, journal d'audit                    |
| `web/`    | application web React (squelette)                                                               |
| `e2e/`    | tests de bout en bout Playwright                                                                |

Règles de contribution : toute route est déclarée dans `shared/src/contracts/routes.ts` ; toute
évolution du schéma est une **nouvelle** migration numérotée ; aucune nouvelle dépendance sans ADR.

## Licence

[GNU Affero General Public License v3.0 ou ultérieure](LICENSE).
