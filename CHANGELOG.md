# Journal des modifications

Format : [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) ; versions : [SemVer](https://semver.org/lang/fr/).

## [0.1.2] — 2026-12-09

- Correctif macOS : le service ne démarrait pas (compte de service créé avec le groupe d'un autre compte, dossier de données resté à root ; double exécution de l'exécutable). L'installateur répare une installation 0.1.1.
- Correctif : l'écran « Paramètres » (administration) affichait « Élément introuvable ».
- Le serveur refuse de démarrer si une fonction de l'interface n'a pas son équivalent côté serveur.
- Guide utilisateur imprimable (`docs/guide/guide-utilisateur.pdf`).
- Mises à jour : Vite 8, Vitest 5, ESLint 10, React Router 8, TypeScript 6 ; Node 22.22 minimum.

## [0.1.1] — 2026-11-27

- Correctif : démarrage de l'exécutable Windows ; construction macOS sur les nouvelles machines GitHub.

## [0.1.0] — 2026-11-27

### Ajouté

- Distribution et TLS (WP10) : HTTPS 8443 avec CA locale à contraintes de nom et certificat serveur
  renouvelé automatiquement ; HTTP 8080 limité à localhost, page de téléchargement de la CA et
  redirection (corrige RT-02) ; exécutable unique Node SEA ; installateurs Windows, macOS, Linux et
  Docker (non signés) ; workflow de publication ; guide d'installation.
- Socle (WP0) : monorepo npm (shared, server, web, e2e), TypeScript strict, ESLint avec règles de
  sécurité maison (`no-sql-concat`, `no-async-in-tx`), Prettier, CI multi-OS (Node 22 et 24).
- Contrats d'API : table unique des routes, codes d'erreur, énumérations, pagination, schémas zod.
- Base SQLite : connexion, transactions synchrones `BEGIN IMMEDIATE`, migrations versionnées
  (`0001_init`, `0002_seed`), contrôle d'intégrité.
- Cryptographie : clé maîtresse et sous-clés HKDF, AES-256-GCM, jetons ; journal d'audit chaîné HMAC.
- HTTP : `buildApp`, enregistrement des routes avec contrôle d'accès refusé par défaut, format d'erreur.
