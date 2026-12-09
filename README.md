# Gestion des stocks d'un cabinet médical

Logiciel libre (AGPL-3.0-or-later) de gestion des stocks pour cabinet médical : produits, lots et
péremptions, emplacements et trousses, alertes, inventaires, exports. Il s'installe sur un PC du
cabinet et s'utilise sur le réseau local, **sans Internet** et **sans aucune donnée patient**.

**Installation** : l'**application de bureau** pour Windows et Mac (Linux : AppImage) est le choix
principal — un ordinateur « poste principal » garde le stock, les autres s'y connectent ; téléphones
et tablettes utilisent le navigateur. Voir le [guide d'installation](docs/guide-installation.md).
Les installateurs « service » et l'image Docker restent publiés pour les intégrateurs.

> État : socle technique (lot WP0). Les fonctions métier arrivent avec les lots suivants.

## Documentation

- [Cahier des besoins](docs/01-besoins.md)
- [Architecture (contrat de développement)](docs/02-architecture.md)
- [Décisions d'architecture (ADR)](docs/adr/README.md)
- [Guide d'installation](docs/guide-installation.md)
- [Politique de sécurité](SECURITY.md)

## Développement

Prérequis : Node.js 22.22+ ou 24 (voir ADR 0004), npm 10+.

```sh
npm ci            # installe exactement le package-lock.json (scripts d'installation désactivés)
npm run lint      # ESLint (règles de sécurité) + Prettier
npm run typecheck # TypeScript strict sur tous les paquets
npm test          # Vitest (shared, server)
```

### Démarrer en développement

```sh
cd server
npm run start -- --data-dir ./.data        # ou : npm run dev (redémarrage automatique)
```

- Écoute en HTTP sur `127.0.0.1:8080` (`--port <n>`, `GS_PORT`) ; `--lan` ouvre toutes les
  interfaces (réseaux privés uniquement, sauf `--allow-public`). Le HTTPS et la CA locale arrivent
  avec le lot WP10 : ne pas exposer ce serveur hors d'un réseau de confiance.
- Données : `--data-dir <dossier>` ou `GS_DATA_DIR` (défaut selon l'OS : `/var/lib/gestion-stock`,
  `%ProgramData%\GestionStock`, `/Library/Application Support/GestionStock`).
- Au premier démarrage, la console affiche le **jeton d'installation** (à nouveau :
  `npm run start -- print-setup-token --data-dir ./.data`). Depuis cette machine (boucle locale) il
  n'est pas exigé ; sinon saisissez-le dans l'assistant (`POST /api/v1/setup`).
- Autres commandes : `reset-admin <identifiant>`, `version`. Arrêt propre par Ctrl+C / SIGTERM.
- Le lanceur utilise `--experimental-transform-types` et un petit crochet de résolution
  (`server/scripts/`) : pas de compilation, aucune dépendance ajoutée.

### Application de bureau (Electron)

```sh
npm run desktop:dev      # SPA + binaire Electron (téléchargé à la demande) + application
npm run desktop:dist     # exécutable du serveur (SEA) + installateur de la plateforme courante
                         #   (Windows NSIS, macOS DMG + zip, Linux AppImage) dans desktop/release/
xvfb-run -a npm run desktop:smoke                 # test de démarrage (poste principal)
xvfb-run -a npm run desktop:smoke -- --secondaire # poste secondaire, CA épinglée
```

- `.npmrc` désactive les scripts d'installation : le binaire Electron se télécharge explicitement
  (`npm run electron:install -w desktop`, fait par `desktop:dev`).
- En développement, l'application lance `packaging/sea/dist/gestion-stock` s'il existe
  (`npm run build:sea`), sinon le serveur TypeScript avec le `node` du système ; ses données vont
  dans un dossier « Gestion du stock (développement) » distinct de l'application installée.
- Sécurité, rôles et choix techniques : [ADR 0080](docs/adr/0080-application-electron.md).

Organisation (npm workspaces) :

| Dossier    | Contenu                                                                                         |
| ---------- | ----------------------------------------------------------------------------------------------- |
| `shared/`  | code pur partagé : contrats d'API (`contracts/routes.ts`), schémas zod, parseur de codes-barres |
| `server/`  | serveur Fastify, base SQLite (`node:sqlite`), cryptographie, journal d'audit                    |
| `web/`     | application web React (squelette)                                                               |
| `desktop/` | application de bureau Electron (assistant, poste principal / secondaire, empaquetage)           |
| `e2e/`     | tests de bout en bout Playwright                                                                |

Règles de contribution : toute route est déclarée dans `shared/src/contracts/routes.ts` ; toute
évolution du schéma est une **nouvelle** migration numérotée ; aucune nouvelle dépendance sans ADR.

## Licence

[GNU Affero General Public License v3.0 ou ultérieure](LICENSE).
