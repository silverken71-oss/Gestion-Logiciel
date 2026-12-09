# Guide d'installation — Gestion des stocks

Ce guide est écrit pour une personne **qui n'est pas informaticienne**. Suivez les étapes dans l'ordre.
Comptez 10 à 15 minutes pour le premier ordinateur, puis 2 minutes par autre appareil.

## Comment ça marche (en 3 phrases)

- Le logiciel s'installe **sur un seul ordinateur du cabinet** : c'est le « serveur ». Laissez-le allumé pendant les heures d'ouverture.
- Les autres ordinateurs, tablettes et téléphones du cabinet s'y connectent avec leur navigateur (Chrome, Edge, Safari…), **sans rien installer d'autre qu'un petit certificat de sécurité** (une seule fois par appareil).
- Rien ne passe par Internet : tout reste dans votre cabinet.

## Ce qu'il vous faut

- Un ordinateur Windows 10 ou 11, ou un Mac (macOS 13 ou plus récent), qui servira de serveur.
- Les droits d'administrateur sur cet ordinateur (le mot de passe de votre session Windows ou Mac).
- Le fichier d'installation :
  - Windows : `GestionStock-Setup-….exe`
  - Mac : `GestionStock-….pkg` (choisissez `arm64` si votre Mac a une puce Apple « M1, M2, M3… », sinon `x64`).
  - Pas sûr pour le Mac ? Menu Apple > « À propos de ce Mac » : si vous lisez « Puce Apple », prenez `arm64`.

> **À savoir :** ce logiciel n'est pas encore « signé » par un éditeur reconnu. Votre ordinateur affichera donc un avertissement la première fois. C'est normal : les étapes ci-dessous vous montrent comment continuer.

---

## 1. Installer sur Windows (ordinateur serveur)

1. **Double-cliquez** sur `GestionStock-Setup-….exe`.
2. Windows affiche **« Windows a protégé votre ordinateur »** (écran bleu) :
   - cliquez sur **« Informations complémentaires »**,
   - puis sur **« Exécuter quand même »**.
3. Répondez **Oui** à la question « Voulez-vous autoriser cette application à apporter des modifications ? ».
4. Cliquez sur **Suivant**, acceptez, puis **Installer**. Patientez environ une minute.
5. À la fin, une fenêtre affiche votre **code d'installation** (une suite de lettres et de chiffres). **Notez-le sur papier** : vous en aurez besoin dans la partie 3.
6. Si Windows demande d'autoriser le logiciel sur le réseau, choisissez **réseau privé** (celui de votre cabinet).
7. Un raccourci **« Ouvrir le stock »** est apparu sur le bureau.

Le logiciel démarre tout seul à chaque allumage de l'ordinateur. Vous n'avez rien à lancer.

## 2. Installer sur Mac (ordinateur serveur)

1. **Double-cliquez** sur `GestionStock-….pkg`.
2. Le Mac répond **« ne peut pas être ouvert car il provient d'un développeur non identifié »** (ou « Apple ne peut pas vérifier… »). Voici comment l'ouvrir quand même :
   - **Méthode 1 (la plus simple)** : faites un **clic droit** (ou touche `Ctrl` + clic) sur le fichier `.pkg`, choisissez **« Ouvrir »**, puis cliquez de nouveau sur **« Ouvrir »** dans la fenêtre qui s'affiche.
   - **Méthode 2 (si « Ouvrir » n'apparaît pas, par exemple sous macOS 15)** : ouvrez **Réglages Système > Confidentialité et sécurité**, descendez jusqu'à la phrase « *GestionStock… a été bloqué* », puis cliquez sur **« Ouvrir quand même »** et saisissez le mot de passe de votre Mac.
3. Suivez l'installation (**Continuer**, **Installer**), saisissez le mot de passe de votre Mac si on vous le demande.
4. À la fin, une fenêtre affiche votre **code d'installation**. **Notez-le sur papier.**
5. Un raccourci **« Ouvrir le stock »** se trouve dans le dossier **Applications**. Vous pouvez le glisser dans le Dock.

> **Bon à savoir** : le logiciel n'apparaît pas comme une application avec une icône « GestionStock ». Il fonctionne en arrière-plan et s'utilise **dans le navigateur** : ouvrez « Ouvrir le stock », ou tapez directement `http://localhost:8080` dans Safari ou Chrome (pensez à l'ajouter aux favoris).

Le logiciel démarre tout seul à chaque allumage du Mac.

## 3. Premier démarrage : créer le compte principal

1. Sur l'ordinateur serveur, double-cliquez sur **« Ouvrir le stock »**. Votre navigateur s'ouvre sur une page de bienvenue.
2. Saisissez le **code d'installation** noté plus haut (s'il est demandé).
3. Suivez les étapes à l'écran : nom du cabinet, puis votre identifiant et un **mot de passe d'au moins 12 caractères** (une phrase facile à retenir fonctionne très bien, par exemple « *cheval agrafe batterie* »).
4. **Très important** : à la fin, le logiciel affiche un **code de récupération** (5 groupes de 5 caractères). **Imprimez-le** ou recopiez-le et **rangez-le en lieu sûr** (coffre, classeur fermé à clé). Il permet de restaurer vos données si l'ordinateur tombe en panne. Il n'est affiché **qu'une seule fois**.

C'est terminé pour le serveur : le logiciel fonctionne déjà sur cet ordinateur.

### Retrouver le code d'installation

Le code ne sert qu'une fois. Si vous l'avez perdu avant de créer le compte :
- **Windows** : ouvrez le menu Démarrer, tapez `cmd`, clic droit sur « Invite de commandes » > **Exécuter en tant qu'administrateur**, puis tapez :
  `"C:\Program Files\GestionStock\gestion-stock.exe" print-setup-token`
- **Mac** : ouvrez l'application **Terminal** et tapez :
  `sudo -u _gestionstock /usr/local/gestion-stock/gestion-stock print-setup-token`

---

## 4. Brancher les autres ordinateurs du cabinet

Pour que le navigateur d'un autre ordinateur accepte la connexion sécurisée, il faut lui **installer le certificat du cabinet**. À faire **une seule fois par ordinateur**.

### 4.1 Trouver l'adresse du serveur

Sur l'ordinateur serveur, ouvrez le logiciel puis **Paramètres > Système** : l'écran affiche les **adresses du logiciel** (par exemple `https://192.168.1.20:8443`) et l'**empreinte du certificat** (une longue suite du type `AB:CD:12:…`). Notez l'adresse : c'est celle que vous taperez sur les autres appareils.

### 4.2 Télécharger le certificat

Sur l'autre ordinateur, ouvrez le navigateur et tapez, dans la barre d'adresse (en remplaçant par **votre** adresse, **sans** le `s` de `https` et avec le port **8080**) :

`http://192.168.1.20:8080/certificat.html`

La page « Installer le certificat » s'affiche. Cliquez sur **« Télécharger le certificat »**. Vérifiez que l'**empreinte** affichée sur la page est **identique** à celle de l'écran Paramètres > Système du serveur : c'est ce qui vous garantit que le certificat vient bien de chez vous.

### 4.3 Installer le certificat

**Sur Windows**
1. Double-cliquez sur le fichier téléchargé `gestion-stock-ca.crt`.
2. **Installer le certificat…** > choisissez **Ordinateur local** > **Suivant** (acceptez la demande d'autorisation).
3. Choisissez **« Placer tous les certificats dans le magasin suivant »** > **Parcourir** > **« Autorités de certification racines de confiance »** > **OK** > **Suivant** > **Terminer**.
4. Fermez puis rouvrez le navigateur. *(Firefox : Paramètres > Vie privée et sécurité > Certificats > Afficher les certificats > Autorités > Importer.)*

**Sur Mac**
1. Double-cliquez sur le fichier `gestion-stock-ca.crt` : « Trousseaux d'accès » s'ouvre. Choisissez le trousseau **Système**.
2. Double-cliquez sur **« Gestion des stocks - CA locale »**, ouvrez la ligne **« Se fier »** et choisissez **« Toujours approuver »**.
3. Fermez la fenêtre et saisissez le mot de passe du Mac pour valider.

### 4.4 Ouvrir le logiciel

Dans le navigateur, tapez l'adresse du serveur avec **`https`** et le port **8443** (par exemple `https://192.168.1.20:8443`). Le cadenas apparaît sans avertissement. Ajoutez la page à vos favoris.

> Astuce : si vous tapez par erreur l'adresse en `http://…:8080`, le logiciel vous redirige tout seul vers l'adresse sécurisée.

---

## 5. Téléphones et tablettes du cabinet

Le téléphone doit être connecté au **Wi-Fi du cabinet**. Commencez comme pour un ordinateur : ouvrez `http://ADRESSE-DU-SERVEUR:8080/certificat.html` et téléchargez le certificat.

### iPhone et iPad
1. Ouvrez la page **avec Safari** et touchez **« Télécharger le certificat »**, puis **Autoriser**.
2. Ouvrez **Réglages** : touchez **« Profil téléchargé »** (en haut), puis **Installer** (code de l'appareil si demandé).
3. Allez dans **Réglages > Général > Informations > Réglages du certificat de confiance** et **activez** « Gestion des stocks - CA locale ».
4. Ouvrez ensuite `https://ADRESSE-DU-SERVEUR:8443` dans Safari.

### Téléphone ou tablette Android
1. Téléchargez le certificat avec **Chrome**.
2. **Paramètres > Sécurité** (ou « Sécurité et confidentialité ») **> Plus de paramètres de sécurité > Chiffrement et identifiants > Installer un certificat > Certificat CA**.
3. Touchez **« Installer quand même »** et choisissez le fichier téléchargé.
4. Ouvrez ensuite `https://ADRESSE-DU-SERVEUR:8443` dans Chrome. Le scan de codes-barres avec la caméra fonctionne alors normalement.

---

## 6. Si quelque chose ne marche pas

| Je vois… | Que faire |
|---|---|
| « Votre connexion n'est pas privée » dans le navigateur | Le certificat n'est pas installé sur cet appareil (partie 4.3), ou le navigateur n'a pas été fermé puis rouvert. |
| « Adresse non reconnue » | Vous utilisez un autre nom ou une autre adresse que celles de Paramètres > Système. Tapez exactement l'adresse affichée. |
| La page ne s'ouvre pas du tout | Le serveur est éteint, ou l'appareil n'est pas sur le Wi-Fi du cabinet. Sous Windows, vérifiez que le réseau est de type **Privé** (Paramètres > Réseau et Internet > propriétés du Wi-Fi). |
| L'adresse a changé après un redémarrage du routeur | Rien à faire : le logiciel met à jour son certificat tout seul (sans réinstaller quoi que ce soit). Utilisez la nouvelle adresse affichée dans Paramètres > Système. |
| J'ai changé d'ordinateur serveur | Installez le logiciel sur le nouveau, puis restaurez la dernière sauvegarde (Paramètres > Sauvegardes) avec le code de récupération. Le certificat de cabinet sera à réinstaller sur chaque appareil. |

## 7. Mettre à jour

Lancez simplement le **nouveau fichier d'installation** par-dessus l'ancien. Une **sauvegarde automatique** est faite avant toute mise à jour et vos données sont conservées. Le certificat des postes reste valable.

## 8. Désinstaller

- **Windows** : Paramètres > Applications > « Gestion des stocks » > Désinstaller.
- **Mac** : demandez de l'aide à votre informaticien (le service doit être arrêté proprement).

Vos **données ne sont jamais supprimées** automatiquement : elles restent dans `C:\ProgramData\GestionStock` (Windows) ou `/Library/Application Support/GestionStock` (Mac).

---

## Pour l'informaticien (Linux, Docker, options)

- **Linux** : décompressez l'archive `gestion-stock-…-linux-….tar.gz` puis `sudo ./install.sh` (utilisateur système `gestion-stock`, service systemd durci, données dans `/var/lib/gestion-stock`).
- **Docker** : `GS_EXTRA_NAMES=192.168.1.20 docker compose -f packaging/docker/compose.yaml up -d` (remplacez par l'adresse du PC hôte : elle est ajoutée au certificat). Données dans le volume `gestion-stock-data`.
- **Ports** : HTTPS **8443** (application), HTTP **8080** (page du certificat, redirection vers HTTPS ; l'application elle-même n'est servie en clair que sur `localhost`). Options : `--https-port`, `--port`, `--extra-name`, et `--tls-cert/--tls-key` pour fournir son propre certificat.
- **Pare-feu Windows** : ouvert pour le profil réseau **Privé** uniquement (jamais Public).
- **Sécurité** : l'autorité de certification locale est limitée par construction (NameConstraints) aux noms et plages privées du cabinet ; sa clé privée est chiffrée dans le dossier de données (`tls/`). Voir `docs/adr/0002-tls-ca-locale.md`.
- **Signature** : paquets non signés pour l'instant (décision du client) ; l'avertissement SmartScreen / Gatekeeper est attendu.
