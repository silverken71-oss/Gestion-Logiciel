# Guide d'installation — Gestion des stocks

Ce guide est écrit pour une personne **qui n'est pas informaticienne**. Suivez les étapes dans l'ordre.
Comptez 10 minutes pour le premier ordinateur, puis 3 minutes par autre ordinateur.

## Comment ça marche (en 3 phrases)

- Vous installez l'application **Gestion du stock** sur les ordinateurs du cabinet, comme n'importe quel logiciel. Un seul d'entre eux est le **poste principal** : c'est lui qui garde le stock. Laissez-le allumé, session ouverte, pendant les heures d'ouverture.
- Les autres ordinateurs sont des **postes secondaires** : au premier lancement, ils se connectent au poste principal (une vérification à faire une seule fois).
- Téléphones et tablettes utilisent leur navigateur (partie 5). Rien ne passe par Internet : tout reste dans votre cabinet.

## Ce qu'il vous faut

- Des ordinateurs Windows 10 ou 11, ou des Mac (macOS 13 ou plus récent), sur le même réseau (box ou Wi-Fi du cabinet).
- Le fichier d'installation de l'application :
  - Windows : `GestionStock-Application-…-win-x64.exe`
  - Mac : `GestionStock-Application-…-mac-arm64.dmg` si votre Mac a une puce Apple (« M1, M2, M3… »), sinon `…-mac-x64.dmg`.
  - Pas sûr pour le Mac ? Menu Apple > « À propos de ce Mac » : si vous lisez « Puce Apple », prenez `arm64`.
- Aucun droit d'administrateur n'est nécessaire.

> **À savoir :** ce logiciel n'est pas encore « signé » par un éditeur reconnu. Votre ordinateur affichera donc un avertissement la première fois. C'est normal : les étapes ci-dessous vous montrent comment continuer.

---

## 1. Installer l'application

### Sur Windows

1. **Double-cliquez** sur `GestionStock-Application-….exe`.
2. Windows affiche **« Windows a protégé votre ordinateur »** (écran bleu SmartScreen) :
   - cliquez sur **« Informations complémentaires »**,
   - puis sur **« Exécuter quand même »**.
3. L'installation se fait toute seule en quelques secondes, puis l'application s'ouvre. Une icône **Gestion du stock** est ajoutée sur le Bureau et dans le menu Démarrer.

### Sur Mac

1. **Double-cliquez** sur le fichier `.dmg`. Une fenêtre s'ouvre : **glissez l'icône « GestionStock » sur le dossier « Applications »**.
2. Ouvrez le dossier **Applications** et double-cliquez sur **GestionStock** (sur Mac, l'application porte ce nom, sans espace). Le Mac répond qu'il **ne peut pas vérifier** l'application (« développeur non identifié ») : cliquez sur **OK** (ou **Terminé**).
3. Ouvrez **Réglages Système › Confidentialité et sécurité**, descendez jusqu'à la phrase « *« GestionStock » a été bloqué…* » et cliquez sur **« Ouvrir quand même »**, puis confirmez avec le mot de passe de votre Mac.
4. L'application s'ouvre. Pour la garder dans le Dock : clic droit sur son icône dans le Dock › **Options › Garder dans le Dock**.

Ces étapes ne sont à faire qu'une fois par ordinateur.

---

## 2. Le poste principal (le premier ordinateur)

1. Au premier lancement, l'application demande le rôle de l'ordinateur : choisissez **« Ce PC est le poste principal »**.
2. Laissez cochée la case **« Démarrer automatiquement à l'ouverture de session »** (recommandé), puis cliquez sur **Démarrer**.
3. Si Windows ou le Mac demande d'**autoriser les connexions réseau** : acceptez, pour les **réseaux privés** uniquement (jamais « public »). Sans cela, les autres postes ne pourront pas se connecter.
4. L'assistant du logiciel s'affiche : nom du cabinet, puis votre identifiant et un **mot de passe d'au moins 12 caractères** (une phrase facile à retenir fonctionne très bien, par exemple « *cheval agrafe batterie* »). Aucun code d'installation n'est demandé sur ce poste.
5. **Très important** : à la fin, le logiciel affiche un **code de récupération** (5 groupes de 5 caractères). **Imprimez-le** ou recopiez-le et **rangez-le en lieu sûr** (coffre, classeur fermé à clé). Il permet de restaurer vos données si l'ordinateur tombe en panne. Il n'est affiché **qu'une seule fois**.

**Fermer la fenêtre n'arrête pas le stock** : l'application reste active, avec son icône dans la **zone de notification** (en bas à droite sous Windows, parfois derrière la flèche « ^ ») ou dans la **barre des menus** en haut de l'écran du Mac. Clic sur cette icône :

- **Ouvrir Gestion du stock** ;
- **Adresse pour les autres postes…** : l'adresse et le **code de vérification** à saisir sur les postes secondaires (le code est aussi affiché directement dans ce menu, et dans le logiciel : **Administration › Système**) ;
- **Lancer à l'ouverture de session** : coché par défaut ;
- **Quitter** : arrête le stock pour **tous** les postes.

Les données sont enregistrées dans le dossier de l'utilisateur qui a ouvert la session (`%APPDATA%\Gestion du stock\donnees` sous Windows, `~/Library/Application Support/Gestion du stock/donnees` sur Mac). Ouvrez donc toujours **la même session** sur le poste principal.

---

## 3. Les postes secondaires (les autres ordinateurs)

1. Installez l'application (partie 1), puis choisissez **« Ce PC se connecte au poste principal »**.
2. Allez **devant le poste principal** : clic sur l'icône de l'application › **Adresse pour les autres postes…** (ou, dans le logiciel, **Administration › Système**). Notez :
   - l'**adresse**, par exemple `PC-ACCUEIL.local` ou `192.168.1.20` ;
   - le **code de vérification** : 16 lettres et chiffres en 4 groupes, par exemple `K7QF-2M9D-XR4T-8HWA`.
3. Sur le poste secondaire, saisissez l'**adresse** puis le **code de vérification**, et cliquez sur **« Se connecter »**. Les majuscules, les espaces et les tirets n'ont pas d'importance ; la lettre O et le chiffre 0 sont équivalents, de même que I, L et 1.
   Vous pouvez aussi cliquer sur **« Rechercher sur le réseau »** puis sur une adresse trouvée : ces adresses sont marquées **« non vérifié »**, car n'importe quel appareil du réseau peut répondre. C'est le **code** qui prouve qu'il s'agit bien du poste principal.
4. - Le code est accepté : c'est terminé.
   - L'application répond que **le code ne correspond pas** : vérifiez le code et l'adresse. Si le code est juste, **ne continuez pas** et prévenez la personne qui gère l'informatique du cabinet : un autre appareil se fait peut-être passer pour le poste principal.

> Lisez toujours le code **sur l'écran du poste principal**. Ne saisissez jamais un code reçu par message, par courriel ou dicté au téléphone par une personne que vous ne connaissez pas.

Ensuite, l'application s'ouvre directement sur le stock. Si le poste principal est éteint, elle le signale ; la consultation hors ligne (lecture seule) reste possible pour les utilisateurs déjà connectés sur ce poste.

> Conseil : préférez le **nom** du poste principal (`PC-ACCUEIL.local`) à son adresse en chiffres, qui peut changer après un redémarrage de la box.

---

## 4. Vous aviez la version 0.1 (service installé)

Si la version 0.1 (« service Gestion des stocks » avec le raccourci « Ouvrir le stock ») est déjà installée sur le PC serveur, l'application le détecte au premier lancement et propose **« Se connecter au serveur déjà installé »** : choisissez-le. L'adresse `127.0.0.1` (« ce PC ») est déjà remplie ; saisissez le **code de vérification** affiché dans le logiciel (**Administration › Système**, en l'ouvrant dans le navigateur comme avant). Si cet écran n'affiche pas de code, mettez d'abord le service à jour avec l'installateur « service » de la même version. Vos données restent où elles sont, le service continue de tourner comme avant, et l'application remplace simplement le navigateur.

Pour passer ensuite au mode « poste principal » (sans service) : dans le logiciel, **Administration › Sauvegardes**, créez et téléchargez une sauvegarde ; désinstallez l'ancienne version ; dans l'application, **Fichier › Changer de mode…** › **poste principal**, puis restaurez la sauvegarde avec le **code de récupération**. Le certificat et donc le **code de vérification** changent : refaites la partie 3 sur les postes secondaires.

---

## 5. Téléphones et tablettes du cabinet

Ils utilisent leur **navigateur**, avec le **certificat du cabinet** à installer une seule fois. Le téléphone doit être connecté au **Wi-Fi du cabinet**.

1. Ouvrez `http://ADRESSE-DU-POSTE-PRINCIPAL:8080/certificat.html` (remplacez par l'adresse de la partie 3, **sans** le `s` de `https` et avec le port **8080**), et touchez **« Télécharger le certificat »**. Vérifiez que l'**empreinte** affichée est **identique** à celle de l'écran Administration › Système.

### iPhone et iPad
1. Ouvrez la page **avec Safari** et touchez **« Télécharger le certificat »**, puis **Autoriser**.
2. Ouvrez **Réglages** : touchez **« Profil téléchargé »** (en haut), puis **Installer** (code de l'appareil si demandé).
3. Allez dans **Réglages > Général > Informations > Réglages du certificat de confiance** et **activez** « Gestion des stocks - CA locale ».
4. Ouvrez ensuite `https://ADRESSE-DU-POSTE-PRINCIPAL:8443` dans Safari et ajoutez-la à l'écran d'accueil.

### Téléphone ou tablette Android
1. Téléchargez le certificat avec **Chrome**.
2. **Paramètres > Sécurité** (ou « Sécurité et confidentialité ») **> Plus de paramètres de sécurité > Chiffrement et identifiants > Installer un certificat > Certificat CA**.
3. Touchez **« Installer quand même »** et choisissez le fichier téléchargé.
4. Ouvrez ensuite `https://ADRESSE-DU-POSTE-PRINCIPAL:8443` dans Chrome. Le scan de codes-barres avec la caméra fonctionne alors normalement.

Un ordinateur peut aussi utiliser un navigateur au lieu de l'application : installez alors le certificat comme ci-dessus (Windows : double-clic sur le fichier › **Installer le certificat…** › **Ordinateur local** › magasin **« Autorités de certification racines de confiance »** ; Mac : trousseau **Système**, puis **« Toujours approuver »**).

---

## 6. Si quelque chose ne marche pas

| Je vois… | Que faire |
|---|---|
| « Le serveur du stock n'a pas pu démarrer » (poste principal) | Une autre application utilise les ports 8080/8443, ou la version 0.1 (service) est installée : choisissez **Fichier › Changer de mode…** puis « Se connecter au serveur déjà installé » (partie 4). |
| « Le poste principal ne répond pas » (poste secondaire) | Le poste principal est éteint, sa session n'est pas ouverte, l'application y a été quittée, ou ce poste n'est pas sur le réseau du cabinet. Sous Windows, vérifiez que le réseau est de type **Privé** (Paramètres > Réseau et Internet > propriétés du Wi-Fi). |
| « Poste injoignable » dans l'assistant | Vérifiez l'adresse (partie 3) et que l'accès réseau a été autorisé sur le poste principal (partie 2, étape 3). |
| « Connexion sécurisée impossible avec ce certificat » | Utilisez exactement le nom ou l'adresse affichés dans Administration › Système du poste principal. |
| L'adresse en chiffres a changé après un redémarrage de la box | Sur le poste secondaire : **Fichier › Changer de mode…**, puis reconnectez-vous en utilisant le **nom** du poste principal. |
| J'ai changé d'ordinateur principal | Installez l'application sur le nouveau (poste principal), puis restaurez la dernière sauvegarde (Administration › Sauvegardes) avec le code de récupération. Refaites la partie 3 sur les postes secondaires et la partie 5 sur les téléphones. |

Journal technique du poste principal : `journaux/serveur.log` dans le dossier de l'application (voir partie 2).

## 7. Mettre à jour

**À partir de la version 0.3.0, l'application se met à jour elle-même.** Quand une nouvelle version est publiée, une fenêtre s'ouvre (au démarrage, puis une fois par jour) : « Une nouvelle version de Gestion du stock est disponible », avec les nouveautés.

- **Installer maintenant** : l'application télécharge la nouvelle version, vérifie qu'elle provient bien de l'éditeur, se ferme, l'installe et se rouvre toute seule (une à deux minutes). Sur le **poste principal**, le stock est indisponible pour les autres postes pendant ce temps : choisissez un moment calme. Vos données sont conservées (une sauvegarde automatique est faite avant toute mise à jour du stock).
- **Plus tard** : la question sera reposée au prochain démarrage ou le lendemain.
- **Ignorer cette version** : elle ne sera plus proposée automatiquement (la suivante, si).

Pour vérifier à tout moment : menu **Fichier › Rechercher les mises à jour…** (ou, sur le poste principal, clic sur l'icône de notification › **Rechercher les mises à jour…**). La case **Rechercher automatiquement les mises à jour**, au même endroit, désactive la recherche quotidienne. Mettez à jour **tous les postes** : les nouvelles versions contiennent aussi les correctifs de sécurité du moteur d'affichage. La version installée est indiquée dans **Administration › Système**.

Si la mise à jour automatique échoue (pas d'Internet, ordinateur protégé), l'application propose d'ouvrir la page de téléchargement : téléchargez alors la nouvelle version et installez-la **par-dessus** l'ancienne (Windows : double-clic sur le nouveau fichier ; Mac : glissez la nouvelle application dans Applications et choisissez **Remplacer**), après avoir quitté l'application (icône › Quitter). **Mac** : la mise à jour automatique n'est possible que si l'application a été glissée dans le dossier **Applications** (et non lancée depuis l'image disque).

**Versions 0.2.x** : elles ne savent pas se mettre à jour seules ; installez la 0.3.0 à la main une dernière fois comme ci-dessus.

**Seule communication avec Internet** : pour les mises à jour, l'application interroge le site de publication (GitHub, connexion chiffrée, sans identifiant ni donnée du cabinet). Le stock lui-même ne quitte jamais le cabinet.

## 8. Désinstaller

- **Windows** : Paramètres > Applications > « Gestion du stock » > Désinstaller (le lancement à l'ouverture de session est retiré aussi).
- **Mac** : quittez l'application, puis glissez **GestionStock** de Applications vers la Corbeille.

- **Linux (AppImage)** : supprimez le fichier `.AppImage` et, si le lancement automatique était activé, `~/.config/autostart/gestion-stock-bureau.desktop`.

Vos **données ne sont jamais supprimées** automatiquement : elles restent dans le dossier indiqué en partie 2.

---

## Pour l'informaticien

- **Application** : Electron, une seule instance ; ADR [0080](adr/0080-application-electron.md). Le poste principal lance l'exécutable du serveur embarqué (`resources/server/gestion-stock`) avec `--lan --data-dir <dossier utilisateur>/donnees` : HTTPS **8443**, HTTP **8080** (page du certificat et redirection ; application en clair sur `localhost` seulement). La fenêtre du poste principal affiche `https://127.0.0.1:8443` en n'acceptant que la CA locale de son dossier de données ; elle refuse de démarrer si un autre programme occupe déjà 8080 ou 8443, et refuse un exécutable serveur modifié ou un lancement avec des options inconnues (débogage, proxy…). Code de vérification des postes : dérivé de l'empreinte SHA-256 de la CA (aussi dans `journaux/serveur.log`). Configuration : `configuration-bureau.json` dans le dossier de l'application (le supprimer relance l'assistant).
- **Poste secondaire** : la CA du cabinet est épinglée dans l'application seulement (rien n'est installé dans le magasin de certificats du système) ; seul l'hôte choisi est concerné.
- **Linux** (bonus) : `GestionStock-Application-…-linux-x86_64.AppImage` (`chmod +x`, puis lancer ; démarrage automatique via `~/.config/autostart`).
- **Installateurs « service » (intégrateurs)** : toujours publiés. Windows `GestionStock-Setup-….exe` (Inno Setup, service WinSW, données `C:\ProgramData\GestionStock`, règle de pare-feu profil Privé, droits administrateur), Mac `GestionStock-….pkg` (LaunchDaemon, données `/Library/Application Support/GestionStock`), Linux `gestion-stock-…-linux-….tar.gz` + `sudo ./install.sh` (systemd durci, `/var/lib/gestion-stock`). Le service démarre avec la machine, sans session ouverte ; le code d'installation s'obtient par `gestion-stock print-setup-token` exécuté avec les droits du service. Les postes s'y connectent avec l'application (mode secondaire) ou un navigateur.
- **Docker** : `GS_EXTRA_NAMES=192.168.1.20 docker compose -f packaging/docker/compose.yaml up -d` (remplacez par l'adresse du PC hôte : elle est ajoutée au certificat). Données dans le volume `gestion-stock-data`.
- **Options du serveur** : `--https-port`, `--port`, `--extra-name`, et `--tls-cert/--tls-key` pour fournir son propre certificat.
- **Sécurité** : l'autorité de certification locale est limitée par construction (NameConstraints) aux noms et plages privées du cabinet ; sa clé privée est chiffrée dans le dossier de données (`tls/`). Voir [ADR 0002](adr/0002-tls-ca-locale.md).
- **Signature** : paquets non signés (décision du client) ; application Mac signée ad hoc, non notarisée ; l'avertissement SmartScreen / Gatekeeper est attendu. Vérifiez les fichiers avec les sommes `.sha256` publiées.
- **Mises à jour** (ADR [0081](adr/0081-mises-a-jour.md)) : requêtes HTTPS vers `api.github.com`, `github.com`, `objects.githubusercontent.com` et `release-assets.githubusercontent.com` (proxy et certificats du système), au démarrage + 30 s puis toutes les 24 h. Chaque version porte un manifeste `mise-a-jour.json` signé (`ssh-keygen -Y sign`, namespace `gestion-stock-mise-a-jour`) ; l'application vérifie la signature avec sa clé publique embarquée, puis la taille et le SHA-256 de l'installateur. Journal : `journaux/mise-a-jour.log` ; réglages : `preferences-mise-a-jour.json` dans le dossier de l'application. Vérification manuelle d'une version : `ssh-keygen -Y verify -f signataires -I publication -n gestion-stock-mise-a-jour -s mise-a-jour.json.sig < mise-a-jour.json` (fichier `signataires` : `publication ` suivi de la clé publique).
