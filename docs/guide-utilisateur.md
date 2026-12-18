# Gestion du stock — Guide utilisateur

## Avant de commencer

Ce guide explique, pas à pas, comment utiliser le logiciel libre « Gestion du stock » dans un cabinet médical. Il s'adresse aux secrétaires, aux praticiens et aux infirmiers. **Aucune connaissance en informatique n'est nécessaire.**

**À quoi sert le logiciel ?** Il vous dit à tout moment ce qu'il y a dans les placards, les réserves et le frigo du cabinet. Il vous prévient quand un produit va manquer ou quand une date de péremption approche. Il ne garde **aucune information sur les patients**.

**Comment lire ce guide ?**

- La partie 1 présente l'écran d'accueil et les menus. Lisez-la une fois.
- La partie 2 contient des **fiches pratiques d'une page**. Chaque fiche décrit une tâche, étape par étape. Gardez-les à portée de main.
- La partie 3 est réservée à la personne **administratrice** du cabinet (comptes, sauvegardes, réglages).
- Les parties 4 à 6 rappellent les bonnes pratiques, répondent aux questions fréquentes et expliquent les mots difficiles.

Dans ce guide, les **boutons et les menus** sont écrits entre guillemets français, exactement comme à l'écran : « Entrée de stock ».

> **Attention** — Ce logiciel est un outil d'aide à la gestion de stock. Il ne remplace pas le registre réglementaire des stupéfiants. Il ne remplace pas non plus la vérification de la date de péremption sur la boîte avant de l'utiliser. Ce n'est pas un dispositif médical.

**L'installation** (installer le logiciel sur l'ordinateur du cabinet, brancher les autres appareils) n'est pas expliquée ici : voir le document **« Guide d'installation »** (`docs/guide-installation.md`).

Qui peut faire quoi ?

| Action | Utilisateur | Administrateur |
|---|:---:|:---:|
| Consulter le stock, les alertes, les lots | oui | oui |
| Entrées, sorties, transferts | oui | oui |
| Inventaires, contrôle des trousses | oui | oui |
| Créer ou modifier un produit | oui | oui |
| Exports PDF, Excel, CSV (stock, péremptions, commandes) | oui | oui |
| Annuler un ancien mouvement | non | oui |
| Comptes, emplacements, catégories, import | non | oui |
| Paramètres, e-mail, sauvegardes, journal d'audit | non | oui |

# 1. Prise en main

## 1.1 Se connecter

1. Ouvrez votre navigateur (Chrome, Edge, Firefox, Safari) sur l'adresse du logiciel. Votre administrateur vous l'a communiquée. Ajoutez-la à vos favoris.
2. Saisissez votre **Identifiant** et votre **Mot de passe**.
3. Cliquez sur « Se connecter ».

![Écran de connexion](images/connexion.png)

- Le bouton « Afficher le mot de passe » permet de vérifier ce que vous tapez.
- Si le logiciel vous demande de **changer votre mot de passe** (première connexion, ou mot de passe provisoire), choisissez une phrase d'au moins 12 caractères. Exemple : « cheval agrafe batterie ». Ne réutilisez pas celle-ci.
- **Mot de passe oublié ?** Demandez à l'administrateur de le réinitialiser. Il vous donnera un mot de passe provisoire.
- Après plusieurs erreurs de mot de passe, le compte se verrouille un moment. Attendez un peu ou demandez à l'administrateur de le déverrouiller.

> **Astuce** — Par sécurité, le logiciel vous déconnecte après une période sans activité (30 minutes par défaut). Un message vous prévient deux minutes avant. Cliquez sur « Rester connecté » pour continuer.

## 1.2 Le tableau de bord, zone par zone

Le tableau de bord (« Accueil ») est le premier écran après la connexion. Il montre l'état du stock en quelques secondes.

![Le tableau de bord](images/tableau-de-bord-page.png "large")

1. **L'en-tête** (tout en haut) : le nom du cabinet, le lien « Aide », votre nom (il ouvre « Mon compte ») et le bouton « Se déconnecter ».
2. **Le menu de gauche** : toutes les pages du logiciel, classées en trois groupes (voir 1.3).
3. **Les quatre gros boutons** : « Entrée de stock » (recevoir une livraison), « Sortie de stock » (soin, casse, périmé), « Scanner » (lire un code-barres) et « Inventaire » (compter un emplacement).
4. **La recherche rapide** : tapez le début d'un nom de produit, puis cliquez sur « Chercher ».
5. **Les chiffres clés** : cinq cartes. Cliquez sur une carte pour voir la liste correspondante.
   - « Ruptures » : produits dont il ne reste plus rien d'utilisable.
   - « Stocks bas » : produits sous leur seuil d'alerte.
   - « Périmés » : lots dont la date est dépassée.
   - « Péremptions sous 30 j » : lots qui périment dans le mois.
   - « Trousses en retard » : trousses d'urgence à contrôler.
6. **« À recommander »** : les produits à commander, avec la quantité conseillée. Le lien « Voir la liste complète » ouvre la page « À commander ».
7. **« Bientôt périmés »** : les lots qui approchent de leur date, avec l'emplacement et le nombre de jours restants.

**Les pastilles d'état.** Chaque état est indiqué par une couleur, une forme et un texte. Vous pouvez donc les reconnaître même sur une impression en noir et blanc.

| Pastille | Signification |
|---|---|
| **En stock** (coche verte) | La quantité est suffisante. |
| **Stock bas** (triangle) | La quantité est sous le seuil : pensez à commander. |
| **Périme dans 6 j** (horloge) | Un lot arrive à péremption. |
| **Rupture** (octogone barré) | Plus aucune unité utilisable. |
| **Périmé** (octogone barré) | Le lot est périmé : à sortir du stock. |
| **Froid** (flocon) | Produit de la chaîne du froid : il va au réfrigérateur. |
| **Stupéfiant** | Produit stupéfiant : le registre officiel est à tenir à part. |

## 1.3 Les menus

Le menu de gauche a trois groupes. Les personnes « utilisateur » ne voient pas le groupe « Administration ».

| Groupe | Menu | À quoi il sert |
|---|---|---|
| Au quotidien | Accueil | Le tableau de bord. |
| | Entrée de stock | Réceptionner une livraison (fiche 1). |
| | Sortie de stock | Sortir un produit (fiche 2). |
| | Transfert | Déplacer du stock d'un emplacement à un autre (fiche 3). |
| | Scanner | Lire un code-barres puis choisir l'action. |
| | Alertes | Toutes les alertes en cours (fiche 7). |
| Stock | Produits | La liste des produits, leur fiche, créer un produit. |
| | Lots et péremptions | Chaque lot, du plus proche de la péremption au plus lointain. |
| | Inventaires | Compter le stock réel (fiche 4). |
| | Trousses d'urgence | Contrôler les trousses (fiche 5). |
| | À commander | La liste des produits à commander (fiche 6). |
| | Mouvements | L'historique de toutes les entrées et sorties. |
| | Exports | Télécharger des états en PDF, Excel ou CSV (fiche 6). |
| Administration | Utilisateurs, Catégories, Emplacements, Import de produits, Paramètres, E-mail, Sauvegardes, Journal d'audit, Système | Voir la partie 3. |

## 1.4 Sur téléphone ou tablette

Le logiciel s'adapte à l'écran. Sur téléphone, le menu se cache derrière le bouton « Menu » (en haut à gauche). Une barre en bas de l'écran donne un accès direct à **Accueil**, **Scanner**, **Stock** et **Alertes**.

![Accueil](images/mobile-accueil.png) ![Scanner](images/mobile-scanner.png) ![Menu](images/mobile-menu.png)

Le téléphone doit être connecté au **Wi-Fi du cabinet**. Pour que la caméra serve de lecteur de codes-barres, le certificat du cabinet doit avoir été installé (voir le guide d'installation, partie 5).

# 2. Fiches pratiques

## Fiche 1 — Réceptionner une livraison

**Pour qui :** tous · **Durée :** 2 à 5 minutes · **Menu :** « Entrée de stock »

![Entrée de stock : une ligne remplie par un scan](images/entree-ligne.png)

1. Cliquez sur « Entrée de stock » (menu de gauche, ou gros bouton de l'accueil).
2. **Scannez chaque boîte.** Avec une douchette, ne cliquez nulle part : le champ « Scanner un code-barres » est déjà prêt, scannez directement. Sans douchette, cliquez sur « Scanner avec la caméra » et présentez le code à la caméra.
3. Pas de code lisible ? Tapez au moins 2 lettres dans « Rechercher un produit par son nom », puis cliquez sur le produit.
4. Une carte apparaît sous « Produits reçus ». Avec un code **DataMatrix** (le petit carré de points), le **numéro de lot** et la **date de péremption** se remplissent seuls. Comparez-les avec l'étiquette de la boîte.
5. Choisissez l'**Emplacement** de rangement (salle de soin, réserve, frigo…).
6. Complétez, si besoin, le **Numéro de lot** et la **Date de péremption** (écrite JJ/MM/AAAA). Les champs marqués « (obligatoire) » doivent être remplis.
7. Indiquez la **Quantité reçue**. Si le produit existe en conditionnement (par exemple 20 unidoses par boîte), choisissez l'« Unité de saisie » : en unités ou en conditionnements.
8. Répétez pour chaque produit de la livraison. Le bouton « Retirer » supprime une ligne saisie par erreur.
9. Cliquez sur « Enregistrer l'entrée » (le bouton indique le nombre de lignes). Un message vert « Entrée enregistrée » confirme. Le bouton « Saisir une autre réception » prépare la suivante.

**Un produit de la chaîne du froid** (étiquette « Froid ») doit aller dans l'emplacement **Frigo**. Si vous choisissez un autre emplacement, un encadré orange apparaît. Cochez « Je confirme le rangement hors du réfrigérateur » seulement si c'est voulu.

**Produit inconnu ?** Le message « Ce code n'est associé à aucun produit » apparaît. Cliquez sur « Créer un produit avec ce code » : la fiche s'ouvre avec le code déjà saisi.

> **Attention** — Le champ « Note (facultatif) » est limité à 140 caractères. N'y écrivez **jamais** de nom ni d'information sur un patient.

## Fiche 2 — Sortir un produit (soin, casse, périmé)

**Pour qui :** tous · **Durée :** 10 secondes · **Menu :** « Sortie de stock »

![Sortie de stock : le lot qui périme en premier est proposé](images/sortie-fefo.png "grand")

1. Cliquez sur « Sortie de stock ».
2. Scannez la boîte, ou cherchez le produit par son nom.
3. Vérifiez l'**Emplacement**. La liste ne propose que les endroits où il reste du stock.
4. Réglez la **Quantité à sortir**. Le logiciel indique « n disponible(s) ici ».
5. Choisissez le **Motif de la sortie** : « Soin », « Périmé », « Casse », « Perte », « Don » ou « Autre ». Avec « Autre », précisez dans la note.
6. Regardez le tableau « Lots qui seront utilisés » : le logiciel a choisi le lot pour vous.
7. Cliquez sur « Sortir » (le bouton rappelle la quantité). Un message vert confirme.

**Vous vous êtes trompé ?** Juste après la sortie, cliquez sur « Annuler la sortie » dans le message qui s'affiche (il reste visible une quinzaine de secondes). Plus tard, voir la fiche « Mouvements » dans la FAQ.

**Pourquoi le logiciel propose-t-il le lot qui périme en premier ?** C'est la règle **FEFO** (« premier périmé, premier sorti »). On utilise d'abord les boîtes les plus proches de leur date, pour ne pas jeter de produits périmés au fond du placard. Les lots sans date passent en dernier. Les lots déjà périmés ne sont jamais proposés pour un soin.

**Sortir un lot périmé du stock :** choisissez le motif « Périmé ». Dans « Imposer un lot précis (facultatif) », choisissez le lot périmé. Cliquez sur « Sortir ».

> **Astuce** — Pour sortir un autre lot que celui proposé (par exemple la boîte déjà ouverte), utilisez « Imposer un lot précis (facultatif) ». Cochez ensuite « Je sors volontairement ce lot (dérogation FEFO) ». La dérogation est notée dans l'historique.

## Fiche 3 — Transférer du stock d'un emplacement à un autre

**Pour qui :** tous · **Durée :** 1 minute · **Menu :** « Transfert »

![Transfert : choix du lot, de la destination et de la quantité](images/transfert.png "grand")

Utilisez cette fiche quand vous déplacez des produits, par exemple de la réserve vers la salle de soin. Le lot et la date de péremption suivent les produits.

1. Cliquez sur « Transfert ».
2. Scannez le produit ou cherchez-le par son nom.
3. Dans « Lot et emplacement d'origine », choisissez la ligne qui correspond à ce que vous déplacez. Elle indique l'emplacement, le lot, la date et la quantité disponible.
4. Dans « Destination », choisissez le nouvel emplacement. Il doit être **différent** de l'origine.
5. Indiquez la « Quantité à déplacer ».
6. Cliquez sur « Enregistrer le transfert ». Le message « Transfert enregistré » confirme.

> **Attention** — Un produit « Froid » qui quitte le frigo déclenche un avertissement. Cochez « Je confirme le transfert hors du réfrigérateur » seulement si c'est voulu (par exemple pour une trousse de visite). Dans le doute, laissez-le au frigo.

> **Astuce** — Transférez des boîtes vers la **trousse d'urgence** pour la remplir : le contrôle de la fiche 5 se fait ensuite sur ce stock.

## Fiche 4 — Faire un inventaire

**Pour qui :** tous · **Durée :** 10 à 30 minutes · **Menu :** « Inventaires »

![Inventaire en cours : les écarts apparaissent](images/inventaire-ecarts.png)

L'inventaire compare ce que le logiciel pense avoir (« Théorique ») avec ce que vous comptez vraiment (« Compté »). Il corrige ensuite le stock. Faites-le une fois par mois, emplacement par emplacement.

1. Cliquez sur « Inventaires », puis sur « Nouvel inventaire ».
2. Dans « Que voulez-vous compter ? », choisissez un emplacement. « Tout le stock » compte tout, c'est plus long.
3. Cliquez sur « Démarrer l'inventaire ». L'inventaire reste ouvert : vous pouvez fermer le navigateur et reprendre plus tard.
4. Comptez physiquement chaque ligne. Pour une ligne :
   - cliquez sur « Compter » : saisissez la « Quantité comptée », puis « Enregistrer le comptage » ;
   - ou, si le compte est exactement celui attendu, cliquez sur « Conforme ».
5. Une ligne différente affiche un **écart** (par exemple −1), avec une icône d'avertissement. Recomptez si cela vous surprend.
6. Une boîte trouvée mais absente de la liste ? Cliquez sur « Ajouter un lot non listé » (lot, date, emplacement, quantité).
7. Quand c'est fini, cliquez sur « Valider l'inventaire ». Le logiciel affiche le nombre de lignes non comptées. Par défaut, leur stock reste **inchangé**. Cochez « Mettre à zéro les lignes non comptées » seulement si vous êtes sûr de les avoir toutes vérifiées.
8. Cliquez sur « Valider et corriger le stock ».

> **Attention** — Une fois l'inventaire validé, il ne peut plus être modifié ni annulé. Pour tout arrêter avant la validation, utilisez « Annuler l'inventaire » (en bas de l'écran).

> **Astuce** — La section « Télécharger le compte rendu » donne le résultat en PDF, Excel ou CSV, à classer.

## Fiche 5 — Contrôler la trousse d'urgence

**Pour qui :** tous (le contenu attendu est défini par un administrateur) · **Durée :** 5 minutes · **Menu :** « Trousses d'urgence »

![Contrôle d'une trousse : attendu et présent](images/trousse-controle.png)

Une trousse d'urgence doit être complète et sans produit périmé. Le logiciel demande un contrôle régulier : tous les 30 jours par défaut. Sur l'accueil, la carte « Trousses en retard » vous alerte.

1. Cliquez sur « Trousses d'urgence ». Pour chaque trousse, la liste indique « Dernier contrôle » et « À jour » ou « En retard de N j ».
2. Cliquez sur « Ouvrir » devant la trousse à contrôler.
3. Dans « Contrôler la trousse », chaque produit attendu s'affiche avec la quantité **attendue** et la date de péremption la plus proche. **Ouvrez la trousse et comptez ce qui s'y trouve vraiment.**
4. Pour chaque produit, réglez « Présent » avec les boutons − et +. Les quantités sont préremplies avec le stock du logiciel : corrigez-les si besoin.
5. Si un produit est périmé ou manquant, ajoutez une « Remarque (facultatif) ».
6. Cliquez sur « Enregistrer le contrôle ».
7. Le résultat s'affiche : « Trousse conforme » ou « Trousse non conforme ». Votre nom et la date sont enregistrés. En cas de manque, les produits manquants rejoignent la liste « À commander ».

> **Attention** — Un produit périmé dans la trousse doit être remplacé. Sortez-le du stock (fiche 2, motif « Périmé »), rangez le produit neuf dans la trousse (fiches 1 et 3), puis refaites le contrôle.

> **Astuce** — Pour modifier la liste des produits attendus dans une trousse, utilisez la section « Contenu attendu » en bas de la page de la trousse, puis « Enregistrer le contenu ». L'administrateur crée la trousse dans « Emplacements » (type « Trousse d'urgence »).

## Fiche 6 — La liste à commander et les exports PDF / Excel

**Pour qui :** tous · **Durée :** 2 minutes · **Menus :** « À commander » et « Exports »

![La liste à commander, groupée par fournisseur](images/a-commander.png)

**La liste à commander**

1. Cliquez sur « À commander ». Le logiciel liste les produits **sous leur seuil**, groupés par **fournisseur**.
2. Pour chaque produit : le stock actuel, le seuil, la quantité « À commander » conseillée et le motif (« Rupture », « Stock bas », « Trousse incomplète »).
3. La quantité conseillée = quantité cible − stock. Elle est arrondie aux boîtes entières.
4. En bas, « Télécharger la liste » : « PDF », « Excel » ou « CSV ». Le bouton « Imprimer la liste » (en haut) imprime directement.
5. Envoyez ensuite la liste à votre fournisseur par votre moyen habituel (e-mail, téléphone). Le logiciel ne passe pas de commande lui-même.

Les produits marqués « échantillon » n'apparaissent pas dans cette liste.

**Les autres exports.** Le menu « Exports » donne trois états :

| État | Contenu |
|---|---|
| État du stock | Tous les lots en stock (filtres « Emplacement » et « Catégorie »). |
| Péremptions | Les lots, classés par date de péremption. |
| Liste à commander | La même liste que ci-dessus. |

Les administrateurs ont aussi les « Mouvements de stock » et le « Journal d'audit » (filtre « Du » / « Au »).

> **Astuce** — Choisissez **PDF** pour imprimer ou afficher (lisible en noir et blanc), **Excel** pour retravailler dans un tableur. **CSV** est un format simple, lisible par tout tableur. Les téléchargements sont limités à 10 par minute.

## Fiche 7 — Comprendre les alertes

**Pour qui :** tous · **Menu :** « Alertes » ou les cartes du tableau de bord

![La page Alertes](images/alertes.png)

Le logiciel calcule les alertes tout seul, plusieurs fois par jour et après chaque mouvement. Chaque alerte a un **type**, une **gravité** (« Critique », « Attention » ou information) et un texte. Les filtres « Statut », « Type » et « Gravité » aident à trier. « Recalculer maintenant » force le calcul.

| Alerte | Quand ? | Gravité | Que faire ? |
|---|---|---|---|
| **Rupture** | Plus aucune unité utilisable. | Critique | Commander en urgence (fiche 6). |
| **Stock bas** | La quantité est au niveau du seuil d'alerte ou en dessous. | Attention | Commander avant la rupture. |
| **Péremption proche** | Un lot périme dans les 90, 30 ou 7 jours (paliers). | Information, Attention, puis Critique | Utiliser en priorité (FEFO), ou sortir à temps. |
| **Périmé** | La date est dépassée. | Critique | Sortir le lot (fiche 2, motif « Périmé »). |
| **Contrôle de trousse en retard** | Une trousse n'est plus contrôlée dans le délai prévu. | Attention | Contrôler la trousse (fiche 5). |
| **Trousse incomplète** | Il manque un produit ou un lot est périmé. | Attention | Compléter la trousse. |

À savoir :

- Un lot est valable **jusqu'à la fin du jour** indiqué. Il est périmé à partir du lendemain.
- Un produit sans date de péremption ne génère jamais d'alerte de péremption.
- Les paliers 90 / 30 / 7 jours sont modifiables par l'administrateur.
- Une alerte disparaît toute seule quand la situation est réglée.

## Fiche 8 — Consulter le stock hors ligne (panne du serveur ou du réseau)

**Pour qui :** tous · **Quand :** le logiciel ne répond plus

![Écran de déverrouillage de la consultation hors ligne](images/hors-ligne-deverrouiller.png)

Si l'ordinateur du cabinet est éteint ou que le Wi-Fi est coupé, vous pouvez quand même **consulter** le stock sur un appareil qui a déjà ouvert le logiciel. C'est du **lecture seule** : vous ne pouvez rien enregistrer.

1. Ouvrez le logiciel comme d'habitude. Le message « Le serveur du cabinet ne répond pas » apparaît, avec « Déverrouiller la consultation hors ligne ».
2. Saisissez votre mot de passe, puis cliquez sur « Déverrouiller ». Les données mises de côté sur cet appareil sont **chiffrées** : le mot de passe est la clé.
3. Un bandeau orange rappelle « Hors ligne — données du JJ/MM HH:MM » : ce sont les données de la dernière synchronisation.
4. Consultez les écrans disponibles : Accueil, Produits (avec la recherche et le scan à la douchette), fiche d'un produit avec ses lots, Alertes et état des trousses.
5. Les boutons d'action (entrée, sortie, transfert…) sont **désactivés** avec une explication.
6. Quand le serveur revient, le bandeau disparaît tout seul, ou cliquez sur « Réessayer de joindre le serveur ».

> **Astuce** — Les **alertes sont recalculées sur votre appareil à la date du jour**. Un lot devenu périmé depuis la dernière synchronisation est donc bien signalé.

> **Attention** — Après **3 mots de passe faux** de suite, un délai d'attente s'allonge. Après **10 erreurs**, les données hors ligne de l'appareil sont **effacées** (la connexion normale reste possible). Elles sont aussi effacées à la déconnexion et après 7 jours. Notez sur papier les besoins urgents pendant la panne, puis saisissez-les quand le logiciel revient.

## Fiche 9 — Retrouver ou créer un produit

**Pour qui :** tous · **Menu :** « Produits »

![La liste des produits](images/produits.png "grand")

1. Cliquez sur « Produits ». Filtrez avec « Recherche », « Catégorie » et « État » (par exemple « Stock bas »). Cliquez sur un nom pour ouvrir la fiche.
2. La **fiche d'un produit** montre le stock par lot et par emplacement, ses caractéristiques, ses codes-barres et l'historique (« Voir l'historique des mouvements »). Les boutons « Entrée » et « Sortie » y sont directement accessibles.
3. Pour **créer un produit**, cliquez sur « Nouveau produit ». Renseignez : « Nom du produit », « Catégorie », « Code-barres (facultatif) », « Fournisseur (facultatif) », « Unité de stock », « Unités par conditionnement », « Seuil d'alerte » (en dessous, l'alerte « Stock bas » s'affiche) et « Quantité cible » (le niveau à retrouver après une commande).
4. Dans « Suivi et conservation », cochez ce qui s'applique : « Suivi par numéro de lot », « Date de péremption obligatoire », « Chaîne du froid (réfrigérateur) », « Stupéfiant », « Échantillon ». Les cases sont préremplies selon la catégorie.
5. Cliquez sur « Enregistrer ».

Un produit arrêté ne se supprime pas : utilisez « Archiver ce produit » en bas de sa fiche. Il disparaît des listes mais son historique reste. « Désarchiver ce produit » le ramène.

> **Attention** — Un produit coché « Stupéfiant » reste soumis au registre officiel, à tenir séparément. Le logiciel ne le remplace pas.

# 3. Pour l'administrateur

Cette partie est destinée à la personne qui a le rôle **Administrateur** (souvent le titulaire du cabinet). Les menus du groupe « Administration » n'apparaissent que pour elle.

## 3.1 Utilisateurs et rôles

Menu : « Administration » > « Utilisateurs ».

![Gestion des utilisateurs](images/admin-utilisateurs.png)

**Créer un compte pour un membre de l'équipe**

1. Cliquez sur « Nouvel utilisateur ».
2. Saisissez l'« Identifiant de connexion » (sans accent ni espace, par exemple « sandrine »), le « Nom affiché » (qui apparaît dans l'historique), le « Rôle » et un « Mot de passe provisoire » de 12 caractères au minimum.
3. Cliquez sur « Créer le compte ». Transmettez le mot de passe provisoire de vive voix : la personne devra le **changer à sa première connexion**.

![Créer un compte](images/admin-utilisateur-nouveau.png)

**Les deux rôles**

- **Utilisateur** : consulter, entrées, sorties, transferts, inventaires, contrôles, exports.
- **Administrateur** : tout ce qui précède, plus les comptes, les réglages, les sauvegardes, le journal d'audit et l'annulation des anciens mouvements.

**Autres actions** (boutons de chaque ligne) : « Modifier » (nom, rôle, case « Compte actif (peut se connecter) »), « Mot de passe » (en donner un nouveau provisoire), « Déverrouiller » (compte bloqué après trop d'erreurs), « Exporter les données » (copie des données personnelles d'un compte) et « Anonymiser » (remplace le nom par « Ancien utilisateur » : **irréversible**).

> **Astuce** — Un compte par personne, jamais de compte partagé : le journal d'audit sait ainsi « qui a fait quoi ». Pour une personne qui part, décochez « Compte actif (peut se connecter) » : son historique est conservé.

## 3.2 Catégories et emplacements

**Catégories** (« Administration » > « Catégories »). Six catégories existent à l'installation : Médicament, Consommable médical, Hygiène, Ménager, Vaccin, Autre. Cliquez sur « Nouvelle catégorie » pour en ajouter une, ou « Modifier » pour la renommer. Deux cases fixent le comportement par défaut des produits de la catégorie : « Suivi par lot par défaut » et « Date de péremption obligatoire par défaut ». « Archiver » masque une catégorie sans rien perdre.

**Emplacements** (« Administration » > « Emplacements »). Un emplacement est un endroit où le stock est rangé : « Salle de soin », « Réserve », « Frigo », « Trousse de visite »… Cliquez sur « Nouvel emplacement » et choisissez son « Type ».

![Les emplacements](images/admin-emplacements.png)

- Le type **Réfrigérateur** est celui où les produits « Froid » peuvent être rangés sans avertissement.
- Les types **Trousse d'urgence** et **Trousse de visite** sont des trousses à contrôler. Le champ « Contrôle tous les (jours) » fixe leur périodicité (30 jours par défaut).
- Pour créer la liste attendue d'une trousse, ouvrez-la dans « Trousses d'urgence » (fiche 5).

## 3.3 Importer des produits depuis un tableur (CSV)

Menu : « Administration » > « Import de produits ». Pratique pour démarrer avec un catalogue existant.

![Import de produits](images/admin-import.png)

1. Cliquez sur « Télécharger le modèle CSV ». Ouvrez-le dans votre tableur (Excel, LibreOffice).
2. Une ligne par produit. Les colonnes obligatoires sont **nom** et **categorie** (le nom exact d'une catégorie existante). Les autres colonnes : unite, conditionnement, seuil_bas, quantite_cible, fournisseur, suivi_lot, peremption_obligatoire, chaine_froid, stupefiant, echantillon, code_barres, notes. Écrivez « oui » ou « non » pour les cases.
3. Enregistrez au format **CSV**. Le fichier fait 2 Mo et 5 000 lignes au maximum.
4. Choisissez-le dans « Fichier CSV » puis cliquez sur « Vérifier sans importer ». **Rien n'est importé à ce stade.**
5. Lisez le résultat : « Fichier valide », ou la liste des erreurs ligne par ligne. Corrigez le fichier et recommencez.
6. Si le fichier est valide, lancez l'import. Il porte uniquement sur les **produits** : les quantités en stock se saisissent ensuite avec des entrées (fiche 1).

> **Attention** — L'import crée de nouveaux produits. Contrôlez les noms avant : les doublons créés par erreur se corrigent en archivant les produits en trop.

## 3.4 Réglages des alertes et de l'e-mail

**Paramètres** (« Administration » > « Paramètres »). Trois blocs :

- **Cabinet** : « Nom du cabinet », « Fuseau horaire » (Europe/Paris), « Délai d'inactivité avant déconnexion (minutes) ».
- **Alertes** : « Paliers d'alerte de péremption (jours) » (de 1 à 4 nombres séparés par des virgules, par exemple 90, 30, 7), « Contrôle des trousses : périodicité par défaut (jours) », « Heure du recalcul quotidien des alertes ».
- **Confort et données** : « Signal sonore à chaque scan », « Autoriser la consultation hors connexion » (fiche 8), « Conservation du journal d'audit (années) » (3 ans par défaut).

Cliquez sur « Enregistrer les paramètres » : le changement s'applique tout de suite aux alertes.

**E-mail** (« Administration » > « E-mail »). Le logiciel peut envoyer **chaque matin un seul récapitulatif** des alertes, uniquement s'il y a du nouveau. Il est **désactivé par défaut**. Sans cela, rien n'est jamais envoyé.

![Réglage de l'e-mail](images/admin-email.png)

1. Cochez « Envoyer le récapitulatif par e-mail ».
2. Dans « Destinataires », saisissez une adresse par ligne (5 au maximum), puis l'« Adresse d'expédition » et l'« Heure d'envoi » (par défaut 07:30).
3. Dans « Serveur d'envoi (SMTP) » : « Serveur », « Port », « Sécurité » (TLS, port 465 en général, ou STARTTLS, port 587), « Identifiant » et « Mot de passe ». Ces informations sont fournies par votre messagerie ou votre fournisseur Internet. Le mot de passe est enregistré chiffré. Laissez-le vide pour conserver l'ancien.
4. Cliquez sur « Enregistrer ».
5. **Testez** : dans « Envoyer un message d'essai », laissez l'adresse vide (le premier destinataire est utilisé) et cliquez sur « Envoyer un message d'essai ». Un encadré « Message envoyé » ou « Échec de l'envoi » indique le résultat. « Dernier envoi » montre l'historique.

> **Astuce** — Si Internet tombe, rien n'est perdu : le logiciel réessaie plus tard. Les alertes à l'écran fonctionnent toujours.

## 3.5 Sauvegardes et code de récupération

Menu : « Administration » > « Sauvegardes ». **C'est la partie la plus importante.** Si l'ordinateur tombe en panne, la sauvegarde permet de tout retrouver.

![Sauvegardes](images/admin-sauvegardes.png)

**Sauvegarder.**

- « Sauvegarder maintenant » crée un fichier daté (extension .gsbak) dans « Sauvegardes disponibles ». Cliquez sur « Télécharger » devant le fichier pour en garder une copie.
- Une sauvegarde **automatique** se fait chaque jour (heure réglable dans « Heure de la sauvegarde quotidienne » ; « Nombre de sauvegardes conservées » : 14 par défaut).
- Renseignez « Dossier de copie externe (facultatif) » : un dossier sur une **clé USB ou un disque externe branché** à l'ordinateur serveur. Les sauvegardes y sont copiées. Cliquez sur « Enregistrer ».
- Une sauvegarde qui reste sur le seul ordinateur ne protège pas d'une panne de cet ordinateur. Gardez **toujours une copie hors du poste**, et apportez-la si possible hors du cabinet.

**Le code de récupération.** Les sauvegardes sont **chiffrées**. Pour les ouvrir, il faut le **code de récupération** : 25 caractères au format `XXXXX-XXXXX-XXXXX-XXXXX-XXXXX`. Il a été affiché **une seule fois**, à la fin de l'installation.

![Le code de récupération à la fin de l'installation](images/setup-recovery.png)

1. **Imprimez-le** (bouton « Imprimer le code » à l'installation) ou recopiez-le **à la main**, sans erreur.
2. **Rangez-le en lieu sûr**, hors de l'ordinateur : coffre, classeur fermé à clé du cabinet. Ne le collez pas sur l'écran.
3. Gardez-en idéalement **un second exemplaire** ailleurs (domicile du titulaire).
4. Ne le copiez pas dans un fichier du même ordinateur et ne l'envoyez pas par e-mail.

**Code perdu ?** Si l'ordinateur fonctionne encore : « Générer un nouveau code ». Confirmez avec votre mot de passe. L'**ancien code ne marche plus** : notez le nouveau immédiatement (« Notez ce code maintenant »), puis cliquez sur « J'ai noté le code ». Sans le code **et** sans accès au logiciel, les sauvegardes sont illisibles.

**Restaurer** (panne, changement d'ordinateur). Ouvrez la zone « Restaurer une sauvegarde » : « Fichier de sauvegarde (.gsbak) » > « Vérifier le fichier ». Saisissez le « Code de récupération » et cochez « Je comprends que les données actuelles seront perdues ». Cliquez sur « Restaurer cette sauvegarde » puis sur « Remplacer les données ». Rechargez la page et reconnectez-vous. Sur un nouvel ordinateur, installez d'abord le logiciel (guide d'installation), puis restaurez.

> **Attention** — Restaurer remplace **toutes** les données actuelles par celles du fichier. Les saisies faites après la sauvegarde sont perdues. Une sauvegarde de l'état actuel est faite avant, par précaution.

> **Astuce** — Chaque lundi, vérifiez que la date de « Dernière sauvegarde » est récente. Pensez à tester une restauration une fois par an sur un autre ordinateur.

## 3.6 Journal d'audit

Menu : « Administration » > « Journal d'audit ». Ce journal enregistre, sans pouvoir être modifié : les connexions réussies et échouées, les mouvements de stock, les changements de produits, de comptes et de réglages, les exports et les sauvegardes. Pour chaque ligne : date, utilisateur, action, objet, adresse du poste.

![Journal d'audit](images/admin-audit.png)

- Filtrez par « Action », par date (« Du », « Au »).
- « Vérifier l'intégrité » contrôle que le journal n'a pas été altéré : « Journal intègre » ou « Anomalie détectée ».
- « Purger les anciennes entrées » supprime les lignes plus anciennes que la durée de conservation réglée (3 ans par défaut). Utilisez-la rarement.
- Le menu « Système » donne la version du logiciel, la taille de la base et les adresses du serveur. Il propose un « Contrôle d'intégrité » de la base (« Lancer le contrôle »).

# 4. Sécurité et bonnes pratiques

**Aucune donnée patient.**

- N'écrivez **jamais** de nom, d'initiales, de date de naissance ni d'information médicale dans une note, un nom de produit ou une remarque. Les champs « Note (facultatif) » sont courts (140 caractères) pour cette raison.
- Notez le **motif** (soin, casse, périmé…), pas **pour qui** le produit a été utilisé.
- Si une donnée patient a été saisie par erreur, prévenez l'administrateur.

**Mots de passe.**

- Un mot de passe **personnel** : ne le prêtez pas, ne le notez pas sur un post-it collé à l'écran.
- Au moins 12 caractères. Une phrase de plusieurs mots est facile à retenir et solide. Évitez les prénoms, dates de naissance ou « 123456 ».
- Changez-le dans « Mon compte » > « Changer de mot de passe » si vous pensez qu'une autre personne le connaît.

**Se déconnecter.** Cliquez sur « Se déconnecter » en quittant le poste, surtout dans une salle accessible aux patients. Le logiciel vous déconnecte aussi tout seul après une période d'inactivité.

**Le logiciel n'est pas sur Internet.** Il fonctionne seulement sur le réseau du cabinet. Ne demandez jamais à quelqu'un de l'ouvrir sur Internet. Les téléphones doivent être sur le Wi-Fi du cabinet.

**Stupéfiants : hors périmètre.** Le logiciel peut marquer un produit « Stupéfiant » (avertissement à l'écran et dans les exports). Il **ne tient pas le registre réglementaire** : continuez à utiliser votre registre officiel et votre coffre.

**Bonnes habitudes.**

- Enregistrez les **sorties au fil de l'eau** : un stock juste donne des alertes justes.
- Faites un **inventaire** par mois (fiche 4) et un **contrôle de trousse** à chaque échéance (fiche 5).
- Vérifiez toujours la **date sur la boîte** avant usage : le logiciel aide, il ne remplace pas votre vérification.
- Signalez tout comportement étrange à l'administrateur.

# 5. Questions fréquentes : que faire si… ?

**Je n'arrive pas à me connecter.** Vérifiez l'identifiant (sans espace) et le mot de passe (majuscules, clavier). Après plusieurs erreurs, le compte se verrouille : attendez un peu, ou demandez à l'administrateur de le déverrouiller (« Déverrouiller »).

**J'ai oublié mon mot de passe.** Demandez à l'administrateur un mot de passe provisoire (« Utilisateurs » > « Mot de passe »). Vous le changerez à la connexion suivante.

**Le logiciel dit « Serveur injoignable » ou la page ne s'ouvre plus.** Vérifiez que l'ordinateur du cabinet est **allumé** et que vous êtes sur le **Wi-Fi du cabinet**. Internet n'est pas nécessaire. En attendant, consultez en lecture seule (fiche 8).

**Le navigateur dit « Votre connexion n'est pas privée ».** Le certificat du cabinet n'est pas installé sur cet appareil. Voir le guide d'installation, parties 4 et 5, ou demandez à l'administrateur.

**La caméra ne scanne pas.** La caméra ne fonctionne qu'avec l'adresse sécurisée (`https://…`) et le certificat installé. Acceptez la demande d'autorisation de la caméra du navigateur. À défaut, utilisez la douchette ou la recherche par nom.

**Le scan affiche « Code illisible ou invalide ».** Rescannez, nettoyez la boîte, ou tapez le code à la main. Si le code reste refusé, cherchez le produit par son nom.

**Le scan dit « Ce code n'est associé à aucun produit ».** Le produit est nouveau : cliquez sur « Créer un produit avec ce code » (fiche 9).

**Je me suis trompé dans une sortie ou une entrée.** Juste après : « Annuler la sortie » dans le message. Plus tard : menu « Mouvements », bouton « Annuler » sur la ligne concernée, avec une explication courte. Un mouvement contraire est alors enregistré : l'historique n'est pas effacé. L'annulation est réservée à l'auteur dans les 24 heures, ou à l'administrateur.

**Le message « Stock insuffisant » apparaît.** Il n'y a pas assez de boîtes dans cet emplacement. Faites d'abord un transfert (fiche 3) ou vérifiez le stock avec un inventaire (fiche 4).

**Le stock affiché ne correspond pas à ce que j'ai sous les yeux.** Des sorties n'ont sûrement pas été saisies. Faites un inventaire de l'emplacement (fiche 4).

**Un produit froid est rangé dans la réserve.** Un avertissement s'affiche pour vous protéger. Replacez-le au frigo avec un transfert (fiche 3).

**Je suis déconnecté pendant une saisie.** La session a expiré par inactivité. Reconnectez-vous et recommencez la saisie : elle n'a pas été enregistrée.

**Une fenêtre propose une nouvelle version du logiciel.** Cliquez sur « Installer maintenant » à un moment calme : l'application se ferme, se met à jour et se rouvre seule ; vos données sont conservées. Sur l'ordinateur principal, les autres postes n'ont pas accès au stock pendant environ une minute. « Plus tard » reporte la question (voir le guide d'installation, partie 7).

**L'ordinateur du cabinet est en panne ou a été remplacé.** Contactez l'administrateur : il restaure la dernière sauvegarde sur le nouvel ordinateur avec le code de récupération (partie 3.5).

# 6. Glossaire

| Mot | Sens |
|---|---|
| **Administrateur** | Compte qui peut tout faire, y compris créer les comptes et gérer les sauvegardes. |
| **Alerte** | Message du logiciel signalant un problème de stock (rupture, stock bas, péremption…). |
| **Archiver** | Masquer un produit, un emplacement ou une catégorie sans effacer son historique. |
| **Chaîne du froid** | Produits à conserver au réfrigérateur (2 à 8 °C), comme les vaccins. Repérés par le flocon et la mention « Froid ». |
| **Code de récupération** | Code de 25 caractères, affiché une seule fois, nécessaire pour ouvrir une sauvegarde. À ranger hors de l'ordinateur. |
| **DataMatrix** | Petit code carré de points imprimé sur certaines boîtes. Il contient le produit, le lot et la date de péremption. |
| **Écart** | Différence entre le stock du logiciel (« Théorique ») et le stock compté. |
| **Emplacement** | Endroit où le stock est rangé (salle de soin, réserve, frigo, trousse…). |
| **FEFO** | « First Expired, First Out » : le lot qui périme en premier sort en premier. |
| **Inventaire** | Comptage réel du stock pour corriger les écarts. |
| **Journal d'audit** | Registre non modifiable qui retrace qui a fait quoi, et quand. |
| **Lot** | Série de fabrication d'un produit, repérée par un numéro et une date de péremption. |
| **Mouvement** | Toute entrée, sortie, transfert ou correction du stock. |
| **Palier** | Nombre de jours avant la péremption qui déclenche une alerte (90, 30, 7 par défaut). |
| **Péremption** | Date après laquelle un produit ne doit plus être utilisé. |
| **Quantité cible** | Quantité souhaitée après réapprovisionnement ; sert à calculer la quantité à commander. |
| **Rupture** | Plus aucune unité utilisable d'un produit. |
| **Sauvegarde** | Copie chiffrée de toutes les données du logiciel (fichier .gsbak). |
| **Seuil d'alerte** | Quantité en dessous de laquelle l'alerte « Stock bas » apparaît. |
| **Stupéfiant** | Produit soumis à une réglementation stricte ; le logiciel n'en tient pas le registre. |
| **Transfert** | Déplacement de stock d'un emplacement à un autre. |
| **Trousse d'urgence** | Emplacement spécial dont le contenu est contrôlé régulièrement. |
| **Utilisateur** | Compte qui peut utiliser le stock mais pas l'administration. |
