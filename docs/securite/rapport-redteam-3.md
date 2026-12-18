# Rapport red team n° 3 : application de bureau Electron (branche `claude/application-bureau`)

- Commit audité : `cb21c648fd55` ; base de comparaison : `main` `39e0ea4294bf` (46 fichiers, +7044/-349).
- Périmètre : `desktop/` (Electron 45.7.0, electron-builder 26.18.0), ADR 0080, workflows CI/Release, régressions serveur/web.
- Méthode : lecture du code, construction réelle (`npm run build:sea`, `electron-builder --linux dir --x64`),
  lecture des fusibles du binaire empaqueté, attaques dynamiques locales sous `xvfb-run` (127.0.0.1 uniquement).
  Scripts : `/tmp/claude-0/-home-user-gestion-logiciel/27b10f12-11e2-526b-be24-3b4bd8b5217a/scratchpad/redteam3/`
  (`imposteur.mjs`, `attaque-localhost.sh`, `faux-principal.mjs`, `tofu.mts`, `pki/`).
- Limites : bac à sable Linux sans IPv6 (variante `::1` de RT3-01 établie par analyse) ; Windows et macOS non exécutés.
- Aucune correction ni aucun commit.

## Synthèse

| ID | Gravité | Titre |
|---|---|---|
| RT3-01 | Moyenne (élevée sur PC partagé) | Poste principal : un faux serveur sur la boucle locale est accepté comme « le » serveur (fenêtre, caméra, saisie des mots de passe) |
| RT3-02 | Moyenne | Mode `service-local` sans aucune authentification du serveur ; marqueur 0.1.x `C:\ProgramData\GestionStock` créable par tout utilisateur Windows |
| RT3-03 | Moyenne | TOFU du poste secondaire : CA récupérée en HTTP clair, confirmée par un simple clic ; la recherche liste n'importe quel répondeur |
| RT3-04 | Faible | Crochets de test `GS_DESKTOP_SMOKE*` actifs dans le binaire livré (épinglage arbitraire par variable d'environnement) |
| RT3-05 | Faible | Commutateurs Chromium acceptés par le binaire livré (`--remote-debugging-port`), non couverts par les fusibles |
| RT3-06 | Faible | macOS : runtime renforcé désactivé + signature ad hoc : injection `DYLD_INSERT_LIBRARIES`, héritage des droits TCC (caméra) |
| RT3-07 | Faible | Exécutable serveur hors ASAR non vérifié ; pas d'intégrité ASAR sous Linux ; installation dans un dossier inscriptible par l'utilisateur |
| RT3-08 | Faible | Outillage de build : `npm audit` passe de 2 à 13 vulnérabilités (1 critique, 1 haute), via electron-builder 26.18.0 |
| RT3-09 | Faible | `shell.openExternal` sans geste ni confirmation : tout `window.open`, toute navigation ou redirection hors origine ouvre le navigateur |
| RT3-10 | Info | Windows : « SIGTERM » = `TerminateProcess`, pas d'arrêt propre du serveur (intégrité des données) |
| RT3-11 | Info | Ni mise à jour automatique ni avis de nouvelle version : Electron/Chromium vieillissent sur les postes |
| RT3-12 | Info | Désinstallation : l'entrée de lancement à l'ouverture de session n'est pas retirée ; la recherche réseau balaie aussi les interfaces VPN/Docker privées |

---

## RT3-01 : Moyenne (élevée sur PC partagé) : un imposteur sur la boucle locale est accepté comme serveur du poste principal

**Fichiers** : `desktop/src/server-process.ts:83-96` (attente de disponibilité), `desktop/src/net-client.ts:110-123`
(`localHealthy` : simple `GET /api/v1/health` = 200 sur 127.0.0.1), `desktop/src/config.ts:102`
(`http://localhost:<port>/`), `desktop/src/navigation.ts:149-161` (caméra accordée à l'origine), `server/src/config.ts:21`
(écoute LAN `0.0.0.0`, IPv4 seulement).

**Scénario A (démontré)** : un autre compte de la machine (PC de cabinet partagé : secrétariat, remplaçant), ou tout
processus non privilégié, écoute déjà sur le port 8080 (TCP 8080 n'est pas privilégié). Au lancement (ouverture de
session), l'enfant SEA échoue avec `EADDRINUSE`, mais **dès la première itération** `start()` interroge
`127.0.0.1:8080/api/v1/health`, qui répond 200 : le démarrage est réputé réussi. La fenêtre, **sans barre d'adresse**,
affiche la page de l'imposteur sur l'origine de confiance `http://localhost:8080` : formulaire de connexion contrefait
(vol des identifiants, y compris administrateur), et l'origine reçoit la **caméra** (`granted`) et l'écriture dans le
presse-papiers. Après trois relances, l'enfant est abandonné (`onFatal`, simple boîte de dialogue) ; la fenêtre reste sur
l'imposteur et l'icône « Ouvrir » y ramène.

**Scénario B (analyse, non reproductible ici faute d'IPv6)** : le serveur n'écoute qu'en IPv4 (`0.0.0.0`). `[::1]:8080`
reste libre **même quand le vrai serveur tourne**. Chromium résout `localhost` en `::1` puis `127.0.0.1` (IPv6 d'abord) :
un processus d'un autre compte qui écoute sur `[::1]:8080` reçoit la fenêtre, alors que le contrôle de santé (forcé en
127.0.0.1) réussit sur le vrai serveur. À vérifier sous Windows et macOS (IPv6 de boucle active par défaut) : lancer
`node imposteur.mjs ::1 8080` puis l'application.

**Preuve (scénario A)** :
```
cd /tmp/claude-0/-home-user-gestion-logiciel/27b10f12-11e2-526b-be24-3b4bd8b5217a/scratchpad/redteam3
./attaque-localhost.sh <...>/desktop/release/linux-unpacked/GestionStock
[imposteur] GET /api/v1/health host=127.0.0.1:18080     <- contrôle de démarrage satisfait par l'imposteur
[imposteur] GET / host=localhost:18080                  <- fenêtre de l'application chargée chez l'imposteur
[imposteur] GET /fuite?camera=granted&micro=denied&secure=true
serveur.log : Démarrage impossible : listen EADDRINUSE: address already in use 0.0.0.0:18080
```
(binaire empaqueté réel, mode test de démarrage uniquement pour choisir les ports ; même chemin de code qu'en production.)

**Correctif recommandé** :
1. Authentifier l'enfant : jeton aléatoire par lancement (32 octets) passé par variable d'environnement ou par un tube
   (pas par la ligne de commande, visible des autres comptes), renvoyé par une route de santé dédiée ou une ligne
   stdout signée. Ne déclarer le serveur prêt que si **ce** processus le confirme (ligne « Sur ce PC » lue sur *son*
   stdout + jeton) ; ne jamais conclure sur la seule réponse d'un port.
2. Mieux : charger `https://127.0.0.1:<httpsPort>` (ou `localhost` avec épinglage) et épingler la CA du dossier de
   données (empreinte lue sur le stdout de l'enfant), comme pour un poste secondaire. À défaut, utiliser `127.0.0.1`
   littéral (et non `localhost`) et faire écouter le serveur aussi sur `::1` (ou en double pile `::`).
3. Si l'enfant meurt pendant le démarrage ou après, fermer/décharger la fenêtre (ne jamais laisser une page servie par un
   tiers) ; vérifier `child.exitCode` après le contrôle de santé.
4. Test : démarrage de l'application avec un port 8080 déjà occupé par un faux serveur → échec attendu.

## RT3-02 : Moyenne : mode `service-local` sans authentification ; marqueur 0.1.x créable par tout utilisateur Windows

**Fichiers** : `desktop/src/legacy.ts:16-17`, `desktop/src/assistant.ts:97-120`, `desktop/src/config.ts:100-103`.

**Scénario** : sous Windows, le groupe « Utilisateurs » peut créer des dossiers dans `C:\ProgramData` (ACL par
défaut). Un utilisateur non administrateur crée `C:\ProgramData\GestionStock` et écoute sur 8080 avec une route
`/api/v1/health` (cf. `imposteur.mjs`). L'assistant d'un autre compte détecte alors un « service 0.1.x **actif** » et
propose **en premier** « Se connecter au serveur déjà installé ». Ce choix est **persisté** (`service-local`) : chaque
lancement charge `http://localhost:8080` **sans aucun contrôle** (pas même celui de RT3-01), caméra accordée. Même
risque, sans marqueur forgé, dès que le vrai service 0.1.x est arrêté (mise à jour, panne) : n'importe quel compte peut
prendre le port. Les marqueurs macOS/Linux (`/Library`, `/etc`, `/opt`) exigent root : non concernés.

**Correctif recommandé** : ne retenir comme marqueur que `%ProgramFiles%\GestionStock\GestionStockService.exe` (dossier
réservé aux administrateurs) et/ou l'existence du service Windows (`sc query`) ; authentifier le service : épingler
la CA du service (lisible via `http://localhost:8080/ca.crt` puis HTTPS `https://localhost:8443` avec épinglage) au
moment du choix, ou exiger la confirmation de son empreinte comme pour un poste secondaire.

## RT3-03 : Moyenne : TOFU du poste secondaire ; CA en clair, confirmée par un clic ; découverte non authentifiée

**Fichiers** : `desktop/src/net-client.ts:67-90` (`/ca.crt` en HTTP), `desktop/src/net-client.ts:126-151`
(découverte : tout hôte répondant « BEGIN CERTIFICATE »), `desktop/src/page-assistant/assistant.ts:137-142`
(confirmation = bouton « Elles sont identiques », l'empreinte renvoyée est celle affichée), `desktop/src/assistant.ts:143-173`.

**Scénario** : un attaquant du réseau du cabinet (poste compromis, Wi-Fi invités mal cloisonné, réponse
LLMNR/NBT-NS/mDNS pour `nom-du-pc`, usurpation ARP) répond sur `:8080/ca.crt` avec sa propre CA et sur `:8443` avec un
certificat signé par elle. La recherche le liste au même rang que le vrai poste (simple liste d'IP), l'empreinte affichée
est la sienne, et la seule barrière est la comparaison visuelle de 64 caractères hexadécimaux, validée par un clic.
Après ce clic, `checkHttps` réussit et la CA de l'attaquant est **épinglée durablement** : interception de toute la
session (identifiants, stock) sans alerte ultérieure. L'empreinte est bien affichée **en entier** (8 groupes de 4 octets),
la comparaison stricte côté processus principal fonctionne : c'est la cérémonie qui est faible (risque d'habitude, aucune
saisie exigée).

**Preuve** (`node --experimental-transform-types --import <worktree>/server/scripts/register-ts.js tofu.mts <worktree>/desktop/src`,
faux principal `faux-principal.mjs` + `pki/`) :
```
découverte : [ '127.0.0.1' ]
CA récupérée : true 0C:AA:3C:60:...:0B:84:0F:A2
contrôle HTTPS avec la CA de l'attaquant : true
décision épinglage (0 = accepté) : 0
```

**Correctif recommandé** : exiger la **saisie** d'une partie de l'empreinte lue sur l'écran Système du principal (par
ex. deux groupes tirés au hasard, ou un code court dérivé de l'empreinte), au lieu d'un bouton ; afficher dans la
recherche le nom du poste et l'empreinte abrégée, signaler s'il y a plusieurs répondeurs ; mentionner dans le guide le
risque d'un poste inconnu dans la liste. En option, un code d'appairage à usage unique affiché sur le principal et
vérifié par le serveur (PAKE ou HMAC sur l'empreinte).

## RT3-04 : Faible : crochets de test actifs dans le binaire livré

**Fichiers** : `desktop/src/main.ts:33`, `:314-327`, `:333-334`, `:373-376`.

**Scénario** : `GS_DESKTOP_SMOKE=1` + `GS_DESKTOP_SMOKE_CONFIG='{"mode":"secondaire",...,"caPem":<CA attaquant>}'`
fait charger et épingler une configuration arbitraire **sans assistant ni confirmation**, et `GS_DESKTOP_USER_DATA`
redirige le profil (cookies, service worker, coffre hors ligne). L'application quitte après le contrôle, ce qui limite la
persistance ; mais tout ce qui peut fixer l'environnement d'un lancement (raccourci tiers, tâche planifiée, script
d'intégrateur) contourne la cérémonie TOFU. Même privilège que l'utilisateur : gravité faible.

**Correctif** : compiler ces chemins hors des paquets livrés (`define` esbuild `GS_DESKTOP_TEST_HOOKS=false` pour
`electron-builder`, build distinct pour le test de démarrage empaqueté), ou au minimum les ignorer si `app.isPackaged`
sans un fichier témoin présent uniquement en CI.

## RT3-05 : Faible : commutateurs Chromium acceptés (`--remote-debugging-port`)

**Constat** : les fusibles désactivent bien `--inspect` et `ELECTRON_RUN_AS_NODE` (vérifié), mais le binaire livré
accepte les commutateurs Chromium : `GestionStock --remote-debugging-port=19222` expose le protocole DevTools
(`/json/list` → `gs-app://assistant/index.html`). On pilote alors la page (et le pont `gsBureau` de l'assistant : choix
d'un poste secondaire, confirmation), on lit les cookies de session, on agit avec la caméra accordée. Exige de modifier le
raccourci, l'entrée `Run` (HKCU) ou `~/.config/autostart` : même utilisateur.

**Preuve** : voir `dbg.log` ; `curl http://127.0.0.1:19222/json/list` renvoie la cible de l'assistant.

**Correctif** : au démarrage, refuser (quitter) si `app.commandLine.hasSwitch('remote-debugging-port' |
'remote-debugging-pipe' | 'remote-allow-origins' | 'host-resolver-rules' | 'proxy-server' | 'ignore-certificate-errors'
| 'disable-web-security' | 'no-sandbox')` en paquet (hors CI racine), ou n'accepter que `--hidden`.

## RT3-06 : Faible : macOS, runtime renforcé désactivé et signature ad hoc

**Fichier** : `desktop/electron-builder.json:52-53` (`identity: "-"`, `hardenedRuntime: false`).

**Scénario** : sans runtime renforcé (ni validation des bibliothèques), `DYLD_INSERT_LIBRARIES` est honoré : un processus
non privilégié lance l'application avec une dylib injectée et hérite des autorisations TCC accordées à l'application
(**caméra**, réseau local), contournant l'invite TCC (classe connue de contournement TCC via apps Electron). Les fusibles
ne couvrent pas DYLD.

**Correctif** : activer `hardenedRuntime: true` même en signature ad hoc (les droits `com.apple.security.cs.allow-jit`
et `allow-unsigned-executable-memory` suffisent à Electron ; pas d'`allow-dyld-environment-variables`, ni de
`disable-library-validation`) ; documenter la limite tant qu'il n'y a pas d'identité Developer ID.

## RT3-07 : Faible : intégrité de l'exécutable serveur et du paquet

**Fichiers** : `desktop/electron-builder.json:31-34, 62-64, 73-75` (`extraResources`), `desktop/src/server-command.ts`
(lancement sans contrôle), `nsis.perMachine: false`.

**Constat** : l'intégrité ASAR (fusible actif, vérifié) ne protège que `app.asar` ; `resources/server/gestion-stock(.exe)`
(130 Mo, le vrai code métier) est lancé sans contrôle d'empreinte. Installation par utilisateur : dossier
`%LOCALAPPDATA%\Programs\…` inscriptible par l'utilisateur ; sous Linux, Electron n'applique pas l'intégrité ASAR
(l'ADR le dit « Windows, macOS »). Même privilège que l'utilisateur : faible, mais l'ADR présente l'intégrité comme acquise.

**Correctif** : injecter à la construction le SHA-256 du SEA dans `main.cjs` (donc couvert par l'intégrité ASAR) et le
vérifier avant `spawn` ; documenter l'absence d'intégrité ASAR sous Linux.

## RT3-08 : Faible : vulnérabilités de l'outillage de build

**Constat** : `npm audit` passe de 2 (main : cross-spawn critique, minimatch faible) à **13** (11 modérées, 1 haute
`tar` ≤ 8.0.1 : évasions de liens symboliques à l'extraction, 1 critique `cross-spawn`), via `electron-builder 26.18.0`
(`app-builder-lib`, `@electron/asar`, `glob`, `minimatch`, `electron-winstaller`, `temp`, `rimraf`). `npm audit --omit=dev` :
0. Uniquement à la construction (CI/Release), mais `tar` extrait des archives téléchargées par electron-builder.

**Correctif** : `npm audit fix` (correctifs non cassants disponibles pour `tar`, `cross-spawn`, `rimraf`, `temp`) ou
`overrides` ; suivre electron-builder.

## RT3-09 : Faible : ouverture de liens externes sans geste utilisateur ni confirmation

**Fichier** : `desktop/src/security.ts:24-45`, `desktop/src/navigation.ts:128-139`.

**Constat** : toute navigation ou redirection hors origine (`will-navigate`, `will-redirect`) et tout `window.open`
(Electron n'a pas de bloqueur de fenêtres) appellent `shell.openExternal` pour n'importe quelle URL http(s), y compris
`http://` et des hôtes du réseau local, sans geste ni confirmation. Avec RT3-01/02 (ou une XSS), la page ouvre le
navigateur du système en boucle vers une page d'hameçonnage. Les schémas non http(s), `javascript:`, `file:` et les
identifiants dans l'URL sont bien refusés (vérifié dans le code et les tests).

**Correctif** : n'appeler `openExternal` que depuis `setWindowOpenHandler` (pas sur une redirection serveur), limiter à
`https:`, imposer un débit (une ouverture par geste) ou une confirmation affichant l'hôte.

## RT3-10 : Info : arrêt non propre du serveur sous Windows

**Fichier** : `desktop/src/server-process.ts:112`. Sous Windows, `child.kill('SIGTERM')` = `TerminateProcess` : ni
fermeture de la base ni fin de sauvegarde en cours ; le délai de 8 s n'a pas d'effet. SQLite WAL reste cohérent, mais
une sauvegarde ou une migration interrompue est possible. **Correctif** : route ou canal d'arrêt (stdin fermé, IPC, requête
locale authentifiée) puis arrêt forcé.

## RT3-11 : Info : pas de mécanisme de mise à jour ni d'avis de nouvelle version

Choix assumé (ADR : aucune requête sortante). Conséquence : Chromium/Electron 45 restera en place sur des postes qui
affichent du contenu réseau. **Correctif** : afficher la version et une date de fin de support recommandée dans
Administration › Système ; avis dans les notes de version ; mentionner dans le guide la réinstallation régulière.

**Suite (0.3.0)** : à la demande du client, l'application recherche et installe elle-même les nouvelles versions
(manifeste signé hors de GitHub, vérifié avant toute installation) : voir l'ADR 0081, section « Analyse de sécurité ».

## RT3-12 : Info : désinstallation et recherche réseau

- La désinstallation NSIS ne retire pas l'entrée de connexion (HKCU `Run` posée par `setLoginItemSettings`) ni
  `~/.config/autostart/gestion-stock-bureau.desktop` (AppImage) : entrée orpheline vers un chemin inscriptible.
  **Correctif** : script `customUnInstall` NSIS supprimant la valeur `Run`.
- `candidateHosts` (`desktop/src/discovery.ts`) balaie le /24 de **toutes** les interfaces privées (VPN d'entreprise,
  Docker, Hyper-V) : requêtes HTTP non sollicitées hors du réseau du cabinet. **Correctif** : ignorer les interfaces
  virtuelles connues et classer par interface de la route par défaut.

---

## Ce qui a résisté

- **Fusibles réellement appliqués** au binaire empaqueté (`npx @electron/fuses read`) : RunAsNode, NODE_OPTIONS,
  `--inspect` désactivés ; intégrité ASAR intégrée et OnlyLoadAppFromAsar actifs ; cookies chiffrés ; file:// sans
  privilège. Vérifié dynamiquement : `ELECTRON_RUN_AS_NODE=1 … -e` n'exécute pas de JS Node ; `--inspect=19229` n'ouvre
  aucun port.
- **Isolation** : `contextIsolation`, `sandbox`, `nodeIntegration(InWorker)` désactivés ; aucun préchargement dans la
  fenêtre de l'application ; pas de DevTools accessibles par menu ou raccourci ; `<webview>` refusé.
- **IPC** : six canaux fixes, `ipcRenderer` non exposé, expéditeur vérifié (`senderFrame.url` sur `gs-app://assistant/`),
  arguments revalidés (types, `parseServerAddress`), CA conservée dans le processus principal ; l'empreinte confirmée doit
  correspondre à la CA en attente pour le même hôte.
- **Protocole `gs-app`** : hôte imposé, extension en liste blanche, normalisation + `startsWith(root + sep)` (pas de
  traversée), CSP stricte, `nosniff` ; aucun `file://`.
- **Navigation** : `will-navigate`, `will-redirect`, `will-frame-navigate` limités à l'origine ; `setWindowOpenHandler`
  refuse ; `javascript:`, `file:`, `data:`, `blob:` et URL avec identifiants jamais transmis à `openExternal`.
- **Permissions** : refus par défaut ; micro refusé même à l'origine (prouvé : `micro=denied`) ; HID/série/USB annulés ;
  assistant sans permission.
- **Épinglage** : par hôte exact (minuscules, IPv4 décimale stricte), feuille non-CA émise et signée par la CA
  épinglée, validité et nom (`checkHost` sans repli sur le CN, `checkIP`) ; autres hôtes → vérification Chromium (-3) ;
  aucun `certificate-error`, aucun `ignore-certificate-errors`. La contre-épreuve CI (CA étrangère) est pertinente.
  Configuration revalidée au démarrage (CA, empreinte, hôte).
- **Saisie d'adresse / découverte** : IPv4 publiques, IPv6, identifiants, schémas autres que http(s) refusés ; réponses
  bornées (16 Kio / 64 Kio), délais, pas de redirection suivie ; concurrence bornée.
- **Processus enfant** : `spawn` sans shell, arguments en tableau, `ELECTRON_RUN_AS_NODE`/`NODE_OPTIONS` retirés de
  l'environnement ; pas d'injection de commande.
- **Droits des fichiers** (Linux, vérifié) : dossier `userData` créé en 0700 par Electron, `configuration-bureau.json`
  0600, `donnees/` 0700, `setup-token.txt` 0600 ; le journal (qui contient le jeton d'installation) est sous `userData` 0700.
- **Instance unique** : `second-instance` ignore `argv` ; aucun protocole ni lien profond enregistré ; `publish: null`.
- **Autostart Linux** : chemin cité et échappé pour `Exec`.
- **CI/Release** : actions épinglées par SHA, `persist-credentials: false`, `permissions: contents: read` (écriture
  seulement pour le job de publication), aucun secret ajouté ; `npm ci --ignore-scripts`, binaire Electron téléchargé
  explicitement ; Dependabot couvre l'espace de travail.
- **Régressions serveur/web** : aucune modification du code de production serveur/web (seulement `web/src/test/setup.ts`
  et la configuration Vitest) ; `npm audit --omit=dev` : 0 ; tests `desktop/test` : 45/45.

---

## Corrections (branche `claude/application-bureau`)

Décisions et justifications : ADR 0080, section « Révision après la revue red team n° 3 ».
Tests de régression : `desktop/test/redteam3.test.ts` (Vitest, toutes plateformes) et
`desktop/scripts/smoke.mjs` (Electron réel : CI Linux sous xvfb, workflow Release sur Windows,
macOS arm64/x64 et Linux). Chaque test échoue sur le commit audité `cb21c648fd55`.

| ID | Correction | Commit(s) | Test de régression |
|---|---|---|---|
| RT3-01 | Fenêtre sur `https://127.0.0.1:<port>` ; CA locale lue dans le dossier de données, comparée à l'empreinte annoncée par **notre** enfant et épinglée ; plus de `/health` en clair ; refus si les ports sont occupés (`127.0.0.1`, `0.0.0.0`, `::1`) ; fenêtre détruite si le serveur ne peut être relancé ; caméra pour cette seule origine. Corrigé au passage : double démarrage du serveur dans le SEA (CA du fichier ≠ CA servie au 1er lancement) | `50491e4`, `d349a38` | `smoke.mjs --imposteur` et `--imposteur --ipv6` (rejoue `imposteur.mjs` : démarrage refusé, aucune page demandée au faux serveur) ; `redteam3.test.ts` « RT3-01 » ; `verify-sea.mjs` (démarrage unique) |
| RT3-02 | Mode `service-local` supprimé : le service 0.1.x est un poste secondaire `127.0.0.1` avec le même code et le même épinglage ; marqueur `C:\ProgramData\GestionStock` retiré | `50491e4` | `redteam3.test.ts` « RT3-02 » ; `logic.test.ts` |
| RT3-03 | Code de vérification (16 caractères, 80 bits, dérivé de l'empreinte SHA-256 complète) affiché sur le principal (Système, icône, journal) et **saisi** sur le secondaire ; CA refusée avant épinglage si le code diffère ; recherche marquée « non vérifié » | `622e565`, `50491e4` | `redteam3.test.ts` « RT3-03 » (rejoue `tofu.mts` + `faux-principal.mjs` : la CA de l'attaquant est refusée avec le vrai code) ; `server/test/tls/verification-code.test.ts` ; `server/test/system/system.test.ts` |
| RT3-04 | Crochets `GS_DESKTOP_SMOKE*` compilés seulement avec `--test-hooks` (`build:test`, `dist:test`), éliminés des paquets livrés | `50491e4` | `redteam3.test.ts` « RT3-04 » (bundle livré sans crochets) ; `smoke.mjs --production` (ASAR livré) |
| RT3-05 | Arguments en liste blanche, commutateurs dangereux refusés avant `ready` (code 3, message) | `59a0811`, `50491e4` | `smoke.mjs --production` (`--remote-debugging-port` : refus, port jamais ouvert ; `--js-flags`, `--proxy-server`, argument inconnu) ; `redteam3.test.ts` « RT3-05 » |
| RT3-06 | macOS : runtime renforcé, signature ad hoc, droits minimaux (JIT, caméra) ; `disable-library-validation` rétabli en 0.2.1 (indispensable en signature ad hoc : la 0.2.0 ne démarrait pas sur un Mac réel, voir ADR 0080) | `59a0811`, `4a5502a` | `packaging.test.ts` ; Release : le paquet livré démarre sur macOS arm64 et x64 (`smoke.mjs`, `--production`) |
| RT3-07 | SHA-256 de l'exécutable serveur embarqué dans `main.cjs`, vérifié avant chaque lancement ; limite Linux (pas d'intégrité ASAR) documentée | `50491e4`, `4a5502a` | `smoke.mjs --serveur-altere` ; `redteam3.test.ts` « RT3-07 » |
| RT3-08 | `npm audit fix`, `overrides.tar` 8.1.6 ; `npm audit --audit-level=high` bloquant en CI (0 critique, 0 haute) | `4f7cf4d` | job CI « Audit des dépendances » ; `packaging.test.ts` |
| RT3-09 | Liens externes : HTTPS seulement, depuis `window.open`/`target=_blank` uniquement, confirmation affichant l'hôte, une à la fois ; navigations hors origine seulement bloquées | `ed853f0` | `redteam3.test.ts` « RT3-09 » ; `logic.test.ts` |
| RT3-10 | Arrêt propre par l'entrée standard (`--stdin-control`, jeton par lancement dans l'environnement ; fermeture du tube = arrêt) puis arrêt forcé | `8d21fc9`, `50491e4`, `4a5502a` | `server/test/control-channel.test.ts` (serveur réel : arrêt propre, code 0) |
| RT3-11 | Documenté : aucune requête sortante, avis de nouvelle version non activé faute de serveur de publication ; version dans Administration › Système ; guide « installer chaque nouvelle version ». **Révisé en 0.3.0 (ADR 0081, demande du client)** : l'application recherche (au démarrage puis toutes les 24 h, désactivable) et installe les nouvelles versions ; manifeste signé SSHSIG (clé hors GitHub) vérifié avec la clé publique embarquée, taille et SHA-256 de chaque installateur, refus des retours en arrière ; analyse de sécurité dans l'ADR 0081 | ce commit, puis branche `claude/mises-a-jour` | `mises-a-jour.test.ts` ; `smoke.mjs --mise-a-jour` |
| RT3-12 | Désinstalleur NSIS : valeur `Run` à nom fixe retirée (hors mise à jour) ; AppImage documentée ; recherche sans interfaces virtuelles (noms, préfixes MAC, interfaces sans adresse matérielle) | `59a0811`, `50491e4` | `packaging.test.ts` ; `redteam3.test.ts` « RT3-12 » |

Limites restantes : l'installation par utilisateur reste inscriptible par l'utilisateur (un
attaquant ayant ses droits peut remplacer l'application entière) ; pas d'identité Developer ID ni
de signature Authenticode (décision du client) ; mises à jour automatiques depuis 0.3.0 (ADR 0081) ; un service 0.1.x
antérieur à cette version n'affiche pas de code et doit être mis à jour avant la connexion.

Vérification : CI verte sur `4a5502a` (lint, types, tests sous Linux, Windows et macOS, audit,
application de bureau sous xvfb) ; workflow Release d'essai `48415378012` vert sur les quatre
plateformes (Windows x64, macOS arm64 et x64 avec runtime renforcé, Linux x64) : construction de
test (fenêtre HTTPS épinglée, faux serveur IPv4 et `::1` refusé) puis paquet livré (aucun crochet
dans l'ASAR, commutateurs dangereux refusés sans ouverture du port de débogage).
