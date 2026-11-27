# Journal des modifications

Format : [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) ; versions : [SemVer](https://semver.org/lang/fr/).

## [Non publié]

### Ajouté

- Socle (WP0) : monorepo npm (shared, server, web, e2e), TypeScript strict, ESLint avec règles de
  sécurité maison (`no-sql-concat`, `no-async-in-tx`), Prettier, CI multi-OS (Node 22 et 24).
- Contrats d'API : table unique des routes, codes d'erreur, énumérations, pagination, schémas zod.
- Base SQLite : connexion, transactions synchrones `BEGIN IMMEDIATE`, migrations versionnées
  (`0001_init`, `0002_seed`), contrôle d'intégrité.
- Cryptographie : clé maîtresse et sous-clés HKDF, AES-256-GCM, jetons ; journal d'audit chaîné HMAC.
- HTTP : `buildApp`, enregistrement des routes avec contrôle d'accès refusé par défaut, format d'erreur.
