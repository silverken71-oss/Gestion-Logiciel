# ADR 0080 — Application de bureau Electron (Windows, macOS ; Linux en bonus)

- **Statut** : acceptée (décision du client, décembre 2026)
- **Contexte** : §1.1 (packaging), §5.7 à §5.9 (en-têtes, réseau, TLS), §5.13 et §7.1 (hors ligne),
  ADR 0002 (CA locale, exécutable SEA). Les installateurs 0.1.x posent un **service système** et un
  **raccourci vers le navigateur** : pour des praticiens non informaticiens, l'absence d'icône
  d'application, la barre d'adresse et les avertissements du navigateur sont des sources d'erreurs.

## Décision

Le logiciel devient une **application de bureau Electron** (`desktop/`, nouvel espace de travail
npm) installable par l'utilisateur, avec icône, fenêtre dédiée sans barre d'adresse, entrée dans le
menu Démarrer / le dossier Applications / le Dock. Le serveur et la SPA ne changent pas : la
fenêtre affiche le serveur existant, avec sa CSP, ses gardes et son mode hors ligne.

### Deux rôles choisis au premier lancement (assistant en français)

1. **Poste principal** : l'application lance le serveur (même écoute que le service 0.1.x :
   HTTPS LAN 8443 avec CA locale, HTTP 8080 limité à la boucle locale, à `/ca.crt` et à la
   redirection), données dans le dossier utilisateur de l'OS (`<userData>/donnees` :
   `%APPDATA%\Gestion du stock` sous Windows, `~/Library/Application Support/Gestion du stock`
   sous macOS). La fenêtre charge `http://localhost:8080` (contexte sécurisé, pas de jeton
   d'installation exigé en boucle locale). Fenêtre fermée → l'application reste dans la zone de
   notification / la barre des menus (Ouvrir, Adresse pour les autres postes, Lancer à l'ouverture
   de session, Quitter). Lancement à l'ouverture de session **activé par défaut**, désactivable
   (`setLoginItemSettings` ; fichier `~/.config/autostart` pour l'AppImage). Une seule instance
   (`requestSingleInstanceLock`).
2. **Poste secondaire** : l'utilisateur saisit l'adresse du poste principal ou lance une recherche
   (sondage de `/ca.crt` sur le /24 des interfaces privées, sans dépendance mDNS). L'application
   télécharge `/ca.crt`, affiche son empreinte SHA-256 au format de l'écran Système et demande de
   confirmer qu'elle est **identique** (TOFU). Après confirmation et un contrôle HTTPS réussi avec
   cette CA, elle l'épingle : `setCertificateVerifyProc` n'accepte, **pour cet hôte seulement**,
   qu'un certificat émis et signé par la CA épinglée, valide et au bon nom (vérifié avec
   `node:crypto` `X509Certificate`) ; tout autre hôte garde la vérification de Chromium (`-3`).
   La vérification TLS n'est jamais désactivée globalement ; aucun gestionnaire
   `certificate-error` n'accepte d'exception.
3. **Migration 0.1.x** : si les fichiers posés par les installateurs 0.1.x sont présents (service
   WinSW, LaunchDaemon `fr.gestion-stock`, unité systemd), l'assistant propose en premier
   « Se connecter au serveur déjà installé » (mode `service-local`, `http://localhost:8080`) plutôt
   que de lancer un second serveur sur les mêmes ports et un second jeu de données. Basculer
   ensuite vers le mode principal = sauvegarde chiffrée depuis le service, désinstallation du
   service, restauration dans l'application (procédure du guide).

La configuration (`configuration-bureau.json`, 0600) est **revalidée** à chaque démarrage (hôte,
PEM de CA, empreinte confirmée) ; toute altération ramène à l'assistant.

### Serveur : processus enfant à partir de l'exécutable SEA embarqué

L'exécutable unique `gestion-stock` (Node SEA, ADR 0002) est construit sur chaque runner et copié
dans `resources/server/` (`extraResources`) ; le processus principal le lance (`spawn`, sans
shell, `windowsHide`), lit ses lignes de démarrage (adresses, empreinte), attend `/api/v1/health`,
le relance au plus trois fois s'il s'arrête, l'arrête par SIGTERM (puis forcé après 8 s) en
quittant. Journal : `<userData>/journaux/serveur.log` (rotation à 5 Mo).

Alternative écartée : exécuter le serveur dans un `utilityProcess` d'Electron (Electron 45 embarque
Node 24.23 avec `node:sqlite`, vérifié). Plus léger (≈ 45 Mo de moins à l'installation), mais :
le serveur tournerait sur le Node d'Electron (BoringSSL au lieu d'OpenSSL : contraintes de nom de
la CA, scrypt, X25519 et `node:sqlite` à requalifier à chaque montée d'Electron) ; le bundle et
ses assets (migrations, SPA, polices) devraient être adaptés à l'ASAR ; un plantage du serveur et
une montée de version d'Electron ne seraient plus isolés. Le processus enfant réutilise **à
l'identique** le binaire déjà vérifié par `verify-sea.mjs` et par les tests d'intégration ; il
reste compatible avec le fusible `RunAsNode` désactivé (le binaire n'est pas Electron).

### Sécurité Electron (checklist officielle « Electron Security »)

| Point | Mise en œuvre |
|---|---|
| Contenu distant | Seule l'origine du serveur (fenêtre) et `gs-app://assistant` (fichiers de l'ASAR, protocole personnalisé standard et sécurisé, pas de `file://`) ; correcteur orthographique désactivé (il téléchargerait des dictionnaires) |
| Isolation | `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `nodeIntegrationInWorker: false`, `webSecurity: true`, `allowRunningInsecureContent: false` ; pas de module `remote` |
| Préchargement | **aucun** pour la fenêtre de l'application ; assistant : `contextBridge` limité à six fonctions fixes (`ipcRenderer` jamais exposé) ; l'expéditeur de chaque IPC est vérifié (`senderFrame.url`) et les arguments revalidés ; la CA téléchargée reste dans le processus principal |
| CSP | celle du serveur, inchangée (§5.7) ; l'assistant a sa propre CSP (`default-src 'none'; script-src 'self'; style-src 'self'`) |
| Navigation | `will-navigate`, `will-redirect`, `will-frame-navigate` limités à l'origine autorisée ; `setWindowOpenHandler` refuse toute fenêtre ; lien http(s) externe sans identifiants → navigateur du système ; autres schémas ignorés ; `<webview>` refusé |
| Permissions | refus par défaut (`setPermissionRequestHandler`, `setPermissionCheckHandler`, `setDevicePermissionHandler`, sélection HID/série/USB annulée) ; seules exceptions, pour l'origine du serveur : caméra **sans micro** (scan) et écriture dans le presse-papiers |
| Certificats | voir épinglage ci-dessus ; pas de `ignore-certificate-errors` |
| Fusibles | `RunAsNode` off, `EnableNodeOptionsEnvironmentVariable` off, `EnableNodeCliInspectArguments` off, `EnableEmbeddedAsarIntegrityValidation` on, `OnlyLoadAppFromAsar` on, `EnableCookieEncryption` on, `GrantFileProtocolExtraPrivileges` off (option `electronFuses` d'electron-builder, `@electron/fuses` inclus dans l'outillage) |
| Paquet | ASAR avec intégrité (Windows, macOS) ; aucune dépendance de production dans l'application |
| Mises à jour | Electron 45.7.0 (dernière stable maintenue) ; Dependabot ; réinstallation pour mettre à jour (pas d'auto-update, aucune requête sortante) |

Le test de démarrage (`desktop/scripts/smoke.mjs`, CI Linux sous xvfb) vérifie dans la page :
`require` et `process` absents, contexte sécurisé, WebCrypto disponible et **service worker actif**
(mode hors ligne), en poste principal et en poste secondaire épinglé ; une contre-épreuve épingle
la CA d'un autre serveur et exige l'échec du chargement.

### Dépendances (versions exactes, développement uniquement)

- `electron` 45.7.0 et `electron-builder` 26.18.0 : outillage de construction, **non livrés comme
  dépendances de production** (`check-no-native` inchangé). `.npmrc` garde `ignore-scripts=true` :
  le binaire Electron n'est téléchargé que sur demande (`npm run electron:install -w desktop`) pour
  le développement et le test de démarrage ; electron-builder télécharge lui-même l'archive
  Electron vérifiée par somme de contrôle pour l'empaquetage.
- Icône : SVG maison (`desktop/assets/icon.svg`) rendu en PNG par un script sans dépendance
  (`desktop/scripts/icons.mjs` : sous-ensemble rect/cercle, suréchantillonnage, zlib de Node) ;
  electron-builder dérive ICO et ICNS du PNG 1024.

### Packaging

- Windows : NSIS **par utilisateur** (sans droits administrateur), installation en un clic,
  raccourcis Bureau et menu Démarrer, désinstalleur ; les données sont **conservées** à la
  désinstallation. Non signé : SmartScreen « Informations complémentaires › Exécuter quand même ».
- macOS : DMG + zip par architecture (arm64 sur `macos-15`, x64 sur `macos-15-intel`), signature
  **ad hoc** (`identity: "-"`, runtime renforcé désactivé faute d'identité Developer ID ; exigée
  sur Apple Silicon), non notarisé : Réglages › Confidentialité et sécurité › « Ouvrir quand même ».
  `NSCameraUsageDescription` et `NSLocalNetworkUsageDescription` renseignés.
- Linux (bonus) : AppImage.
- Le workflow Release construit ces installateurs **en plus** des installateurs « service »
  (Inno Setup, .pkg, archive Linux) et de l'image Docker, conservés pour les intégrateurs.

## Ce qui remplace quoi

| 0.1.x | Désormais (choix principal) |
|---|---|
| Service système (WinSW / LaunchDaemon) démarré au boot, compte de service | Application ouverte à l'ouverture de session de l'utilisateur, icône de notification |
| Données dans `%ProgramData%` / `/Library/Application Support` (ACL, 0700) | Données dans le dossier utilisateur (droits du compte de l'utilisateur) |
| Raccourci « Ouvrir le stock » vers le navigateur | Fenêtre de l'application |
| Postes secondaires : installer la CA dans le magasin du système / du navigateur | Postes secondaires : application, empreinte confirmée une fois, CA épinglée dans l'application seulement |
| Règle de pare-feu posée par l'installateur (profil Privé) | Invite du système au premier lancement (autoriser pour les réseaux privés) |

Téléphones et tablettes restent sur le navigateur (CA installée comme avant, §5.9).

## Conséquences et limites

- Le stock n'est disponible pour les autres postes que lorsqu'une session est ouverte sur le poste
  principal (et non plus dès le démarrage de la machine) ; documenté. Les intégrateurs qui veulent
  un service gardent les installateurs 0.1.x.
- Les données appartiennent au compte de l'utilisateur qui a choisi « poste principal » : un autre
  compte Windows/macOS sur le même PC ne voit pas le stock (il peut se connecter en poste
  secondaire à `localhost`). Le chiffrement au repos reste celui du serveur (§5.10).
- Taille : ≈ 120 à 170 Mo installés (Electron + exécutable SEA).
- Installation par utilisateur : pas de règle de pare-feu Windows préposée ; l'invite du système
  doit être acceptée (réseaux privés).
- Pas de signature d'éditeur ni de notarisation (décision du client, ADR 0002) ; pas de mise à jour
  automatique.
- Le test de démarrage tourne en CI sur Linux uniquement ; Windows et macOS sont couverts par la
  construction des installateurs (workflow Release) et la recette manuelle du guide.
