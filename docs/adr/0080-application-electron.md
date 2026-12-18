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
   sous macOS). La fenêtre charge `https://127.0.0.1:8443` avec la CA locale **épinglée**
   (RT3-01, voir « Révision RT3 ») ; pas de jeton d'installation exigé en boucle locale. Fenêtre fermée → l'application reste dans la zone de
   notification / la barre des menus (Ouvrir, Adresse pour les autres postes, Lancer à l'ouverture
   de session, Quitter). Lancement à l'ouverture de session **activé par défaut**, désactivable
   (`setLoginItemSettings` ; fichier `~/.config/autostart` pour l'AppImage). Une seule instance
   (`requestSingleInstanceLock`).
2. **Poste secondaire** : l'utilisateur saisit l'adresse du poste principal ou lance une recherche
   (sondage de `/ca.crt` sur le /24 des interfaces privées **physiques**, sans dépendance mDNS ;
   résultats présentés comme **non vérifiés**) et **saisit le code de vérification** (16
   caractères) lu sur le poste principal. L'application télécharge `/ca.crt`, recalcule le code à
   partir de l'empreinte SHA-256 de cette CA et refuse tout écart (RT3-03). Après un contrôle
   HTTPS réussi avec cette CA, elle l'épingle : `setCertificateVerifyProc` n'accepte, **pour cet hôte seulement**,
   qu'un certificat émis et signé par la CA épinglée, valide et au bon nom (vérifié avec
   `node:crypto` `X509Certificate`) ; tout autre hôte garde la vérification de Chromium (`-3`).
   La vérification TLS n'est jamais désactivée globalement ; aucun gestionnaire
   `certificate-error` n'accepte d'exception.
3. **Migration 0.1.x** : si les fichiers posés par les installateurs 0.1.x sont présents (service
   WinSW dans `%ProgramFiles%`, LaunchDaemon `fr.gestion-stock`, unité systemd), l'assistant
   propose « Se connecter au serveur déjà installé » plutôt que de lancer un second serveur sur les
   mêmes ports et un second jeu de données : c'est une connexion de **poste secondaire** à
   `127.0.0.1`, avec le même code de vérification (RT3-02 ; l'ancien mode `service-local` en HTTP
   non authentifié est supprimé). Basculer
   ensuite vers le mode principal = sauvegarde chiffrée depuis le service, désinstallation du
   service, restauration dans l'application (procédure du guide).

La configuration (`configuration-bureau.json`, 0600) est **revalidée** à chaque démarrage (hôte,
PEM de CA, empreinte confirmée) ; toute altération ramène à l'assistant.

### Serveur : processus enfant à partir de l'exécutable SEA embarqué

L'exécutable unique `gestion-stock` (Node SEA, ADR 0002) est construit sur chaque runner et copié
dans `resources/server/` (`extraResources`) ; le processus principal le lance (`spawn`, sans
shell, `windowsHide`) après avoir vérifié son SHA-256 (RT3-07), lit ses lignes de démarrage
(adresses, empreinte), attend un contrôle HTTPS **avec la CA locale** sur `127.0.0.1` (RT3-01), le
relance au plus trois fois s'il s'arrête, l'arrête par une demande authentifiée sur l'entrée
standard (`--stdin-control`, puis forcé après 8 s) en quittant (RT3-10). Journal : `<userData>/journaux/serveur.log` (rotation à 5 Mo).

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
| Préchargement | **aucun** pour la fenêtre de l'application ; assistant : `contextBridge` limité à quatre fonctions fixes (`ipcRenderer` jamais exposé) ; l'expéditeur de chaque IPC est vérifié (`senderFrame.url`) et les arguments revalidés ; la CA téléchargée reste dans le processus principal |
| CSP | celle du serveur, inchangée (§5.7) ; l'assistant a sa propre CSP (`default-src 'none'; script-src 'self'; style-src 'self'`) |
| Navigation | `will-navigate`, `will-redirect`, `will-frame-navigate` limités à l'origine autorisée ; `setWindowOpenHandler` refuse toute fenêtre ; lien **HTTPS** externe sans identifiants (`window.open` / `target=_blank` uniquement) → confirmation affichant l'hôte puis navigateur du système (RT3-09) ; navigation ou redirection hors origine simplement bloquée ; autres schémas ignorés ; `<webview>` refusé |
| Permissions | refus par défaut (`setPermissionRequestHandler`, `setPermissionCheckHandler`, `setDevicePermissionHandler`, sélection HID/série/USB annulée) ; seules exceptions, pour l'origine du serveur : caméra **sans micro** (scan) et écriture dans le presse-papiers |
| Certificats | voir épinglage ci-dessus ; pas de `ignore-certificate-errors` |
| Fusibles | `RunAsNode` off, `EnableNodeOptionsEnvironmentVariable` off, `EnableNodeCliInspectArguments` off, `EnableEmbeddedAsarIntegrityValidation` on, `OnlyLoadAppFromAsar` on, `EnableCookieEncryption` on, `GrantFileProtocolExtraPrivileges` off (option `electronFuses` d'electron-builder, `@electron/fuses` inclus dans l'outillage) |
| Paquet | ASAR avec intégrité (Windows, macOS ; **non appliquée par Electron sous Linux**) ; SHA-256 de l'exécutable serveur embarqué dans `main.cjs` et vérifié avant chaque lancement ; aucune dépendance de production dans l'application |
| Ligne de commande | paquet installé : arguments en liste blanche (`--hidden`, `-psn_…` macOS, `--no-sandbox` Linux), commutateurs Chromium dangereux refusés avant `ready` (RT3-05) |
| Crochets de test | `GS_DESKTOP_SMOKE*` compilés seulement par `build:test` / `dist:test` ; éliminés des paquets livrés (RT3-04) |
| Mises à jour | Electron 45.7.0 (dernière stable maintenue) ; Dependabot ; **depuis 0.3.0** : recherche, téléchargement et installation depuis l'application, manifeste signé SSHSIG vérifié avec la clé publique embarquée (ADR 0081) ; seule requête hors du cabinet (GitHub, HTTPS, sans identifiant), désactivable |

Le test de démarrage (`desktop/scripts/smoke.mjs`, CI Linux sous xvfb ; Release sur les quatre
plateformes) vérifie dans la page : `require` et `process` absents, contexte sécurisé, WebCrypto
disponible et **service worker actif** (mode hors ligne), en poste principal et en poste secondaire
épinglé ; une contre-épreuve épingle la CA d'un autre serveur et exige l'échec du chargement ; les
régressions RT3 rejouent un faux serveur sur la boucle locale (IPv4 et `::1`), un exécutable
serveur modifié et les commutateurs dangereux sur le paquet livré.

### Dépendances (versions exactes, développement uniquement)

- `electron` 45.7.0 et `electron-builder` 26.18.0 : outillage de construction, **non livrés comme
  dépendances de production** (`check-no-native` inchangé). `overrides.tar` = 8.1.6 (RT3-08) :
  app-builder-lib et node-gyp exigent encore `tar` 7, vulnérable (extraction d'archives
  téléchargées) ; tar 8 garde la même API CommonJS (`extract`, `create`), vérifié par la
  construction des paquets. `npm audit --audit-level=high` est bloquant en CI (restent des
  vulnérabilités modérées de `glob`/`minimatch` dans electron-builder, sans correctif compatible). `.npmrc` garde `ignore-scripts=true` :
  le binaire Electron n'est téléchargé que sur demande (`npm run electron:install -w desktop`) pour
  le développement et le test de démarrage ; electron-builder télécharge lui-même l'archive
  Electron vérifiée par somme de contrôle pour l'empaquetage.
- Icône : SVG maison (`desktop/assets/icon.svg`) rendu en PNG par un script sans dépendance
  (`desktop/scripts/icons.mjs` : sous-ensemble rect/cercle, suréchantillonnage, zlib de Node) ;
  electron-builder dérive ICO et ICNS du PNG 1024.

### Packaging

- Windows : NSIS **par utilisateur** (sans droits administrateur), installation en un clic,
  raccourcis Bureau et menu Démarrer, désinstalleur (qui retire l'entrée de lancement à
  l'ouverture de session, RT3-12) ; les données sont **conservées** à la désinstallation. Non signé : SmartScreen « Informations complémentaires › Exécuter quand même ».
- macOS : DMG + zip par architecture (arm64 sur `macos-15`, x64 sur `macos-15-intel`), signature
  **ad hoc** (`identity: "-"`, exigée sur Apple Silicon) avec **runtime renforcé** (RT3-06) et
  droits minimaux (`packaging/entitlements*.mac.plist` : JIT de V8, caméra pour l'application ;
  `disable-library-validation`, indispensable tant que la signature est ad hoc ; jamais
  `allow-dyld-environment-variables`), non notarisé :
  Réglages › Confidentialité et sécurité › « Ouvrir quand même ».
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
| Postes secondaires : installer la CA dans le magasin du système / du navigateur | Postes secondaires : application, code de vérification saisi une fois, CA épinglée dans l'application seulement |
| Règle de pare-feu posée par l'installateur (profil Privé) | Invite du système au premier lancement (autoriser pour les réseaux privés) |

Téléphones et tablettes restent sur le navigateur (CA installée comme avant, §5.9).

## Conséquences et limites

- Le stock n'est disponible pour les autres postes que lorsqu'une session est ouverte sur le poste
  principal (et non plus dès le démarrage de la machine) ; documenté. Les intégrateurs qui veulent
  un service gardent les installateurs 0.1.x.
- Les données appartiennent au compte de l'utilisateur qui a choisi « poste principal » : un autre
  compte Windows/macOS sur le même PC ne voit pas le stock (il peut se connecter en poste
  secondaire à `127.0.0.1`, avec le code de vérification). Le chiffrement au repos reste celui du serveur (§5.10).
- Taille : ≈ 120 à 170 Mo installés (Electron + exécutable SEA).
- Installation par utilisateur : pas de règle de pare-feu Windows préposée ; l'invite du système
  doit être acceptée (réseaux privés).
- Pas de signature d'éditeur ni de notarisation (décision du client, ADR 0002). Mises à jour
  proposées et installées par l'application depuis 0.3.0 (ADR 0081).
- Le test de démarrage complet tourne en CI sur Linux et, dans le workflow Release, sur Windows et
  macOS (construction de test puis paquet livré) ; la recette manuelle du guide reste nécessaire
  (caméra, invite du pare-feu, désinstallation).

## Révision après la revue red team n° 3 (décembre 2026)

Rapport : `docs/securite/rapport-redteam-3.md` (section « Corrections » : commits et tests).

- **RT3-01 — confiance du poste principal en SON serveur.** Choix : HTTPS épinglé plutôt qu'un
  défi par secret partagé. La fenêtre charge `https://127.0.0.1:<port>` (adresse **littérale** :
  `localhost` peut être résolu en `::1`, où le serveur n'écoute pas et où un autre compte pourrait
  écouter). Pour cet hôte, seule la CA locale est acceptée ; elle est lue dans le dossier de
  données de l'application (`<userData>/donnees/tls/ca.crt`, compte de l'utilisateur, clé privée
  chiffrée) et doit avoir l'empreinte annoncée sur la sortie standard de **notre** processus
  enfant. Posséder la clé de la CA prouve l'identité du serveur à chaque connexion, et pas
  seulement au démarrage : un secret par lancement n'aurait authentifié que le contrôle de
  disponibilité, pas les requêtes suivantes de la fenêtre. Un contrôle HTTPS avec cette CA (et non
  plus `/health` en clair) déclare le serveur prêt ; l'application refuse de démarrer si un autre
  programme écoute déjà sur ses ports (`127.0.0.1`, `0.0.0.0`, `::1`) et détruit la fenêtre si
  le serveur ne peut être relancé. La caméra n'est accordée qu'à cette origine authentifiée.
  Le contrôle HTTPS du processus principal vérifie lui-même le certificat
  (`verifyServerCertificate`) : la pile TLS d'Electron (BoringSSL) refuse les contraintes de noms
  de la CA locale. Corrigé au passage : l'exécutable SEA démarrait `main()` deux fois (CA du
  fichier pouvant différer de la CA servie au premier lancement).
- **RT3-02 — service 0.1.x.** Le mode `service-local` est **supprimé** : la connexion au service
  déjà installé est une connexion de poste secondaire à `127.0.0.1` (même code de vérification,
  même épinglage). Le marqueur `C:\ProgramData\GestionStock` (créable par tout utilisateur) n'est
  plus retenu ; le marqueur restant ne fait qu'afficher le bouton. Le code n'est affiché que par
  les serveurs de cette version : un service plus ancien doit d'abord être mis à jour.
- **RT3-03 — vérification hors bande obligatoire.** Code de vérification de 16 caractères (base32
  de Crockford, 4 groupes de 4, 80 bits) = SHA-256 à séparation de domaine de l'empreinte SHA-256
  **complète** de la CA (`server/src/tls/verification-code.ts`, partagé par le serveur et
  l'application). Affiché sur le poste principal (Administration › Système, menu de l'icône de
  notification, boîte « Adresse pour les autres postes », journal de démarrage), il doit être
  **saisi** sur le poste secondaire ; il est comparé dans le processus principal à celui de la CA
  reçue, avant tout épinglage. L'attaquant du réseau ne voit pas le code et ne peut pas produire
  une autre CA de même code (seconde préimage ≈ 2^80). Un code par appairage (PAKE) a été écarté :
  il exigerait un état côté serveur et une dépendance cryptographique pour un gain marginal.
- **RT3-04 — crochets de test.** Constante de construction `__GS_TEST_HOOKS__` (esbuild `define`,
  `minifySyntax`) : `npm run build`/`dist` les éliminent, `build:test`/`dist:test` les gardent pour
  la CI. Le workflow Release teste une construction de test **supprimée** avant de construire les
  paquets livrés, puis vérifie que l'ASAR livré ne contient aucun crochet.
- **RT3-05 — ligne de commande.** Liste blanche des arguments (plutôt qu'une liste noire de
  commutateurs Chromium, ouverte) ; `--no-sandbox` reste accepté sous Linux (intégration de bureau
  des AppImage, bac à sable SUID impossible dans une AppImage) ; contrôle complémentaire par
  `app.commandLine.hasSwitch`. Sortie (code 3) avant `ready` : le serveur DevTools n'est pas
  encore ouvert.
- **RT3-06 — macOS.** Runtime renforcé avec signature ad hoc ; l'exécutable serveur embarqué est
  signé avec les droits « hérités » (JIT seulement). Limite : sans identité Developer ID, pas de
  notarisation. **Révision 0.2.1** : `disable-library-validation` est rétabli. Avec une signature
  ad hoc, l'exécutable et « Electron Framework » n'ont pas d'identifiant d'équipe et macOS (26)
  refuse de charger le framework (« different Team IDs ») : la 0.2.0 s'arrêtait au lancement sur
  un Mac réel, alors que le test de démarrage passait sur les machines de CI. Les autres
  protections du runtime renforcé restent actives (variables DYLD refusées, mémoire protégée).
  À retirer avec une identité Developer ID.
- **RT3-07 — intégrité.** SHA-256 de l'exécutable serveur calculé à la construction
  (`--require-server` pour `dist`) et vérifié avant chaque lancement et relance. L'installation par
  utilisateur reste dans un dossier inscriptible par l'utilisateur : la protection vaut contre une
  altération accidentelle ou par un programme qui ne modifierait que l'exécutable serveur, pas
  contre un attaquant ayant les droits de l'utilisateur (il peut aussi remplacer l'application
  entière). **Linux** : Electron n'applique pas l'intégrité ASAR ; l'AppImage n'est protégée que par
  les droits du fichier (et la somme SHA-256 publiée avec la version).
- **RT3-08 — outillage.** `npm audit fix` + `overrides.tar` ; audit « haute » bloquant en CI.
- **RT3-09 — liens externes.** HTTPS seulement, uniquement depuis `window.open`/`target=_blank`,
  après confirmation affichant l'hôte (le clic sur « Ouvrir » est le geste), une demande à la fois.
- **RT3-10 — arrêt propre.** Option serveur `--stdin-control` : ligne `arret <jeton>` (jeton de
  32 octets par lancement, transmis par l'environnement) ou fermeture du tube (application
  arrêtée ou plantée : plus de serveur orphelin) → arrêt propre ; arrêt forcé après 8 s.
- **RT3-11 — mises à jour (documenté ; révisé en 0.3.0 par l'ADR 0081 à la demande du client :
  recherche activée par défaut, désactivable, source fixe GitHub, manifeste signé).** Texte d'origine : Toujours aucune requête sortante : pas
  d'auto-update ni d'avis de nouvelle version (désactivé par défaut faute de serveur de
  publication ; une future option devra rester désactivée par défaut et ne contacter qu'une
  adresse configurée par l'administrateur). La version est affichée dans Administration ›
  Système ; le guide demande de réinstaller chaque nouvelle version publiée (correctifs
  d'Electron/Chromium).
- **RT3-12 — désinstallation et recherche.** Valeur `Run` à nom fixe retirée par le désinstalleur
  NSIS (pas lors d'une mise à jour) ; AppImage : `~/.config/autostart/gestion-stock-bureau.desktop`
  à supprimer à la main (documenté, pas de désinstalleur). La recherche ignore les interfaces
  virtuelles (noms connus, préfixes MAC de VM/Docker, interfaces sans adresse matérielle).
