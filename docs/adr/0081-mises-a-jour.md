# ADR 0081 — Mises à jour depuis l'application de bureau

- **Statut** : acceptée (demande du client, décembre 2026) ; révise RT3-11 et l'ADR 0080
  (« aucune requête sortante », « pas de mise à jour automatique »).
- **Contexte** : le logiciel est distribué gratuitement par un médecin à ses confrères, non
  informaticiens. Le client souhaite : « quand il y a des modifications sur le logiciel, un
  pop-up de mise à jour » au lieu de télécharger et d'installer lui-même chaque version.
  Jusqu'ici, l'application ne faisait aucune requête sur Internet (RT3-11) et chaque poste
  devait être réinstallé à la main, ce qui laissait vieillir Electron/Chromium sur les postes.

## Décision

L'application recherche elle-même les nouvelles versions publiées sur GitHub, les propose dans
une fenêtre, puis, avec l'accord de l'utilisateur, les télécharge, les **authentifie**, les
installe et redémarre. Aucune nouvelle dépendance : module `net` d'Electron, `node:crypto`,
outils du système (`ditto`, `codesign`, `plutil` sous macOS).

`electron-updater` est écarté : dépendance de production supplémentaire, et sous macOS il passe
par Squirrel.Mac, qui exige une signature Developer ID (nous signons en ad hoc, ADR 0080).

### Authenticité : manifeste signé par une clé hors de GitHub

- Le workflow Release (job `manifeste`) produit `mise-a-jour.json` : format, identifiant de
  l'application (`fr.gestion-stock.bureau`), version, date, notes courtes (section du CHANGELOG)
  et, pour `win-x64`, `mac-arm64`, `mac-x64`, `linux-x64` : nom, taille et SHA-256 de
  l'installateur (NSIS, zip macOS, AppImage). Script : `desktop/scripts/manifeste-mise-a-jour.mjs`.
- Il le signe avec `ssh-keygen -Y sign -n gestion-stock-mise-a-jour` (format SSHSIG d'OpenSSH,
  Ed25519, SHA-512) et la clé privée du secret de dépôt `GS_UPDATE_SIGNING_KEY` (fichier
  temporaire 0600 supprimé à la sortie, jamais affiché). La signature est **revérifiée** par
  `ssh-keygen -Y verify` contre la clé publique embarquée du dépôt : un mauvais secret fait
  échouer la publication. Sans secret : avertissement, installateurs publiés sans manifeste.
- Le manifeste et sa signature sont joints **après** les installateurs.
- L'application embarque la **clé publique** (`desktop/packaging/cle-mise-a-jour.pub`, compilée
  dans `main.cjs` par `build.mjs`, constante `__GS_UPDATE_PUBLIC_KEY__`) et vérifie elle-même
  la signature (`desktop/src/sshsig.ts`, format PROTOCOL.sshsig) : clé de la signature
  **identique octet pour octet** à la clé embarquée, namespace exact, champ réservé vide,
  SHA-512 seulement, Ed25519 (`crypto.verify`). Sans clé embarquée, la fonction est désactivée
  (aucune requête).
- Pourquoi SSHSIG : outil standard (`ssh-keygen`, présent sur Mac, Windows et les runners),
  format documenté et simple à vérifier sans dépendance ; la clé reste hors de GitHub, donc un
  compte GitHub compromis ne suffit pas à pousser une mise à jour.

### Recherche

- Source : `GET https://api.github.com/repos/silverken71-oss/Gestion-Logiciel/releases?per_page=10`
  (les versions sont publiées en « pre-release » : `/releases/latest` ne les renvoie pas).
- Candidates : étiquettes `vX.Y.Z` ou `VX.Y.Z` (stables seulement), hors brouillons,
  **strictement supérieures** à la version installée, de la plus haute à la plus basse, quatre
  au plus. Pour chacune : `mise-a-jour.json` et `.sig` téléchargés à des adresses **construites
  localement** ; signature vérifiée ; version du manifeste **égale** à celle de l'étiquette ;
  entrée de la plateforme présente avec le nom **attendu** (calculé localement). La première
  valide est proposée ; les autres sont journalisées (`journaux/mise-a-jour.log`).
- Quand : 30 s après le démarrage puis toutes les 24 h si « Rechercher automatiquement les mises
  à jour » est coché (par défaut ; menu Fichier et menu de l'icône de notification) ; à tout
  moment par « Rechercher les mises à jour… ». Recherche automatique silencieuse en cas d'erreur
  (hors ligne) ; « Ignorer cette version » est mémorisé et ne vaut que pour la recherche
  automatique. Réglages : `preferences-mise-a-jour.json` à côté de `configuration-bureau.json`
  (fichier séparé pour survivre à « Changer de mode… »).
- Réseau (`desktop/src/update-net.ts`) : `net.request` dans une session Electron dédiée en
  mémoire (`gs-mise-a-jour`), donc **magasin de certificats et proxy du système**, jamais la CA
  du cabinet ni l'épinglage de la fenêtre ; HTTPS seulement ; origines autorisées
  `api.github.com`, `github.com`, `objects.githubusercontent.com`,
  `release-assets.githubusercontent.com` (vérifié : `github.com/…/releases/download/…`
  redirige vers le stockage des fichiers joints) ; redirections suivies à la main et revérifiées
  (5 au plus) ; `credentials: 'omit'`, pas de cache, User-Agent `GestionStock-MiseAJour` ;
  délais (30 s sans données, 60 s au total pour les petites ressources, 60 min pour
  l'installateur) ; tailles bornées (liste 2 Mo, manifeste 64 Ko, signature 8 Ko, installateur
  = taille exacte du manifeste, 600 Mo au plus).

### Fenêtre

Boîte native : « Une nouvelle version (X) de Gestion du stock est disponible. Vous utilisez la
version Y. », nouveautés, et sur le poste principal : « pendant la mise à jour (environ une
minute), le stock sera indisponible pour les autres postes ». Boutons « Installer maintenant »,
« Plus tard », « Ignorer cette version ». Progression : barre de la fenêtre / de la barre des
tâches / du Dock (`setProgressBar`) et info-bulle de l'icône de notification. En cas d'échec :
message clair et, en dernier recours, ouverture de la page de la version **après la confirmation
de lien externe existante** (RT3-09).

### Installation (`desktop/src/update-install.ts`)

Le fichier est téléchargé dans `<userData>/mises-a-jour/maj-XXXXXX/` (dossier `mkdtemp`, 0700 ;
fichier créé exclusivement, 0600), son nom est calculé localement, sa taille et son SHA-256
sont vérifiés à la fin du téléchargement **puis de nouveau juste avant usage**. L'application
quitte ensuite normalement (`before-quit` : arrêt propre du serveur embarqué) et l'installation
préparée est lancée dans `will-quit`. Les données de l'utilisateur ne sont jamais touchées.

- **Windows** : installateur NSIS par utilisateur lancé directement (`spawn`, sans shell) avec
  `--updated /S --force-run` : silencieux, marqué « mise à jour » (le désinstalleur garde
  l'entrée de lancement à l'ouverture de session, RT3-12), relance de l'application en fin
  d'installation avec l'argument `--updated`, ajouté à la liste blanche (RT3-05). Pas de droits
  administrateur (installation par utilisateur).
- **macOS** : zip de l'architecture extrait par `ditto -x -k` ; `GestionStock.app` contrôlé
  (`codesign --verify --deep --strict`, identifiant `fr.gestion-stock.bureau`,
  `CFBundleShortVersionString` = version attendue) ; son **CDHash** est relevé ; le paquet est
  copié à côté du paquet en place (`.GestionStock-mise-a-jour-<aléa>.app`, même volume) et la
  copie doit avoir le même CDHash, revérifié juste avant l'échange. Un script détaché (`/bin/sh`,
  chemins passés en **arguments**, jamais insérés dans le texte) attend la fin du processus
  (2 min au plus), renomme l'ancien paquet en sauvegarde, met le nouveau à sa place, restaure
  l'ancien en cas d'échec, supprime la sauvegarde et relance par `open`. Paquet introuvable,
  lancé depuis l'image disque ou « translocalisé » (non déplacé dans Applications), ou dossier
  non modifiable → page de téléchargement. Les droits `disable-library-validation` (correctif
  0.2.1) sont inchangés.
- **Linux (AppImage)** : fichier désigné par `$APPIMAGE` (chemin absolu `.AppImage`),
  nouvelle AppImage copiée à côté (0755), revérifiée puis renommée par-dessus (remplacement
  atomique) ; relance par `app.relaunch`.
- Échec au lancement final : l'application actuelle est relancée.

### Tests

- Unitaires (`desktop/test/mises-a-jour.test.ts`) : signatures produites à la volée par
  `ssh-keygen` avec des clés **jetables** (acceptée ; message modifié, signature altérée, autre
  clé, autre namespace, SHA-256, armure ou base64 invalides refusés), manifeste (champs, noms
  imposés, notes nettoyées), choix de version (retour en arrière déguisé, version égale ou
  inférieure jamais demandée, signature absente, plateforme absente), adresses, générateur du
  workflow (noms croisés avec l'application), chemins d'installation, script d'échange macOS
  **exécuté** (chemin piégé `"$(x)"`, succès et restauration), paquet livré (clé embarquée,
  crochets absents), workflow (signature, vérification, ordre de publication).
- Test de démarrage (`smoke.mjs --mise-a-jour`, construction de test, CI Linux et Release sur
  les quatre plateformes) : faux serveur de versions HTTPS local dont le certificat n'est
  accepté que par la construction de test ; vrai module `net` et vraie vérification Ed25519
  d'Electron : détection, refus d'une signature altérée, d'une autre clé, d'un retour en
  arrière, d'une version non signée, d'une redirection vers un hôte non autorisé et d'un
  fichier d'empreinte différente ; téléchargement par redirection ; User-Agent et absence de
  cookie.
- **Non testé automatiquement** : la boîte de dialogue elle-même, et l'installation réelle
  (lancer NSIS en silencieux, remplacer un paquet `.app` dans `/Applications`, remplacer une
  AppImage, relances) : elles exigent un poste réel avec une version publiée et signée. Recette
  manuelle : installer la version N, publier N+1 signée, vérifier sur Windows, Mac (arm64 et
  Intel) et Linux la proposition, l'installation, le redémarrage et la conservation des données.

## Analyse de sécurité (relecture « pirate »)

| Attaquant / scénario | Résultat |
|---|---|
| Réseau (Wi-Fi, proxy) : réponse modifiée, faux manifeste, installateur piégé | HTTPS avec vérification du système ; surtout, signature Ed25519 de la clé hors GitHub puis taille + SHA-256 de chaque installateur : refus. |
| Redirection vers un autre hôte (ou `http:`) | Chaque redirection est revérifiée (HTTPS, origine en liste blanche, sans identifiants) : refus. |
| GitHub compromis **sans** la clé privée : nouvelle version, fichiers remplacés | Manifeste non signé ou installateur d'empreinte différente : refus. |
| Rejeu : ancien manifeste signé publié sous une étiquette plus haute (retour en arrière vers une version vulnérable) | Version du manifeste ≠ étiquette : refus ; et jamais de version ≤ version installée. |
| Gel : l'attaquant masque les nouvelles versions | Non détectable (pas de date d'expiration) ; conséquence : pas de mise à jour proposée, comme avant. Accepté. |
| Épuisement : réponses énormes, lentes, nombreuses versions | Tailles et délais bornés, 4 candidates au plus, une seule recherche/mise à jour à la fois. |
| Noms et chemins venant du réseau (`../`, `..\\`, caractères spéciaux) | Jamais utilisés : noms et adresses calculés localement, comparés au manifeste signé ; étiquettes au format strict. |
| Notes de version piégées (caractères de contrôle, inversion de sens) | Signées, puis nettoyées et tronquées avant affichage. |
| Fichiers temporaires | Dossier `mkdtemp` 0700 sous le dossier utilisateur, fichier créé exclusivement 0600 ; revérification juste avant exécution (TOCTOU) ; restes supprimés au démarrage suivant. |
| macOS : paquet `.app` substitué après contrôle (signature ad hoc = cohérence seulement) | CDHash du paquet extrait de l'archive authentifiée exigé de la copie installée, juste avant l'échange. Fenêtre résiduelle entre ce contrôle et le renommage : un attaquant capable d'écrire dans `/Applications` peut de toute façon remplacer l'application installée. |
| Injection de commande (relance, script) | `spawn`/`execFile` avec tableau d'arguments ; script macOS à texte fixe, chemins en arguments (testé avec un chemin piégé). |
| Relance : réouverture de commutateurs dangereux | Seul `--updated` est ajouté à la liste blanche (RT3-05) ; `--updated=…`, `--force-run` et le reste restent refusés. |
| Gatekeeper / SmartScreen | Le fichier téléchargé par l'application ne porte pas d'attribut de quarantaine (macOS) ni de marque « Internet » (Windows) : ces contrôles ne s'appliquent pas, la vérification ci-dessus en tient lieu. |
| Crochets de test (faux serveur, certificat de test) | Compilés seulement dans les constructions de test (`__GS_TEST_HOOKS__`) ; test du paquet livré. |
| Vol de la clé privée | Permettrait de diffuser une mise à jour malveillante à tous les postes. Clé à garder hors ligne (copie de sauvegarde chiffrée) ; en cas de fuite : nouvelle clé, nouvelle version installée à la main sur chaque poste. |

Corrigé pendant la relecture : l'épinglage du CDHash macOS (le contrôle `codesign` seul
n'aurait pas détecté un autre paquet ad hoc de même identifiant et version), la désactivation
du correcteur orthographique dans la session dédiée.

## Conséquences

- L'application contacte GitHub (au démarrage + 30 s, puis toutes les 24 h) : adresse IP et
  version d'Electron visibles de GitHub ; aucune donnée du cabinet ni identifiant n'est envoyé.
  Désactivable (menu).
- Le stock est indisponible pour les autres postes pendant la mise à jour du poste principal
  (environ une minute).
- Le client doit garder la clé privée : sans elle, plus de mise à jour automatique (les
  installateurs restent publiés et installables à la main).
- Les postes en 0.2.x n'ont pas cette fonction : la 0.3.0 doit être installée à la main une
  dernière fois.
