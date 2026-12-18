# Journal des modifications

Format : [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) ; versions : [SemVer](https://semver.org/lang/fr/).

## [0.3.0] — 2026-12-18

### Ajouté

- **Mises à jour depuis l'application** (ADR 0081, demande du client) : au démarrage puis une fois
  par jour, l'application vérifie s'il existe une nouvelle version et propose de l'installer
  (« Installer maintenant », « Plus tard », « Ignorer cette version »). Elle la télécharge, en
  vérifie l'authenticité (manifeste signé, empreinte de chaque fichier), l'installe et redémarre ;
  les données sont conservées. Menu « Rechercher les mises à jour… » (et dans l'icône de
  notification) ; recherche automatique désactivable.
- Workflow de publication : manifeste `mise-a-jour.json` signé (`ssh-keygen`, secret
  `GS_UPDATE_SIGNING_KEY`) et vérifié avec la clé publique embarquée avant d'être joint.

### Modifié

- L'application contacte désormais GitHub (HTTPS, sans identifiant ni cookie) pour les mises à
  jour : décision RT3-11 révisée à la demande du client.

## [0.2.1] — 2026-12-10

### Corrigé

- **macOS** : l'application s'arrêtait dès le lancement (« Vérifiez auprès du développeur… »).
  Avec une signature ad hoc, la validation des bibliothèques du runtime renforcé empêchait le
  chargement d'Electron Framework ; elle est désactivée pour cette seule raison (ADR 0080).
- **macOS** : fermer la fenêtre en plein écran laissait un écran noir ; le plein écran est
  quitté avant de masquer la fenêtre.
- Guide d'installation : sur Mac, l'application s'appelle **GestionStock** dans Applications.

## [0.2.0] — 2026-12-10

### Ajouté

- **Application de bureau** (Electron 45, ADR 0080), désormais le mode d'installation principal :
  installateurs Windows (NSIS par utilisateur, raccourcis Bureau et menu Démarrer), macOS (DMG +
  zip, arm64 et x64, signature ad hoc) et Linux (AppImage), construits par le workflow Release.
  - Assistant de premier lancement : **poste principal** (l'application lance le serveur, données
    dans le dossier utilisateur, icône de notification, lancement à l'ouverture de session, instance
    unique) ou **poste secondaire** (adresse saisie ou recherchée sur le réseau, empreinte de la CA
    du cabinet confirmée puis épinglée pour ce seul hôte).
  - Migration : un service 0.1.x détecté est proposé en premier (connexion à `localhost`).
  - Sécurité : sandbox et isolation, aucune intégration Node, navigation et fenêtres limitées à
    l'origine du serveur, permissions refusées sauf caméra et presse-papiers, fusibles Electron,
    ASAR avec contrôle d'intégrité, aucune requête hors du cabinet.
  - Test de démarrage en CI (xvfb) : poste principal, poste secondaire épinglé, CA étrangère refusée,
    service worker (mode hors ligne) actif dans la fenêtre.

### Modifié

- Guide d'installation réécrit pour l'application ; les installateurs « service » (Inno Setup,
  .pkg, archive Linux) et l'image Docker restent publiés pour les intégrateurs.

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
