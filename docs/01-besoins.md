# Cahier des besoins — Gestion des stocks d'un cabinet médical

Version 0.1 — Statut : à valider par le client

## 0. Contexte et principes

Logiciel libre et gratuit de gestion des stocks d'un cabinet médical (médecins généralistes, kinésithérapeutes, infirmiers, dentistes, sages-femmes) : médicaments, consommables médicaux, produits d'hygiène (savon, gel hydroalcoolique), produits ménagers.

Décisions validées par le client :

| Sujet | Décision |
|---|---|
| Architecture | Application web LOCALE, installée sur un PC du cabinet, accessible depuis les navigateurs des autres postes du réseau local. Les données restent au cabinet. |
| Comptes | Multi-comptes, rôles `admin` / `utilisateur`, journal d'audit « qui a fait quoi ». |
| V1 | Scan code-barres, alertes e-mail optionnelles, export PDF et Excel. |
| Alertes | Rupture, stock bas, péremption proche (paliers 90/30/7 j par défaut), périmé. |
| Stock | Gestion par lots avec date de péremption, sortie FEFO. |
| Données patient | AUCUNE donnée patient stockée, ni saisie libre susceptible d'en contenir (voir EF-92). |
| V2 (hors périmètre) | Référencement produit sur un catalogue en ligne ; commandes fournisseurs automatisées. |

Principe directeur : « utilisable par n'importe qui sans formation ». Toute action courante doit tenir en 3 clics ou moins depuis le tableau de bord.

## 1. Personas et cas d'usage

### 1.1 Personas

| Persona | Rôle logiciel | Besoins clés | Contraintes |
|---|---|---|---|
| Sandrine, secrétaire médicale | utilisateur | Réceptionner les livraisons, savoir quoi commander, voir les alertes | Peu de temps, interruptions fréquentes, peu à l'aise en informatique |
| Dr Martin, médecin généraliste (titulaire) | admin | Vue d'ensemble, alertes, trousse d'urgence conforme, exports | Veut un écran lisible en 5 secondes |
| Léa, infirmière (cabinet de groupe) | utilisateur | Déclarer une sortie pour un soin, vérifier le frigo vaccins | Gants aux mains, sortie en quelques secondes |
| Karim, kinésithérapeute | utilisateur | Suivre consommables (gel, draps d'examen, électrodes) | Stock simple, peu de références |
| Mme Dubois, responsable informatique ponctuelle (souvent le titulaire) | admin | Installer, sauvegarder, créer des comptes | Aucune compétence d'administration serveur |

### 1.2 Journée type

1. **Matin — alertes** : le praticien ouvre le tableau de bord ; 2 produits en stock bas, 1 lot de vaccin péremption à 7 jours, gel hydroalcoolique en rupture.
2. **Réception d'une livraison** : la secrétaire scanne chaque boîte (douchette). Le Datamatrix GS1 pré-remplit produit, lot et péremption ; elle saisit la quantité et l'emplacement, valide. Pour un produit inconnu, une fiche est proposée avec le GTIN déjà renseigné.
3. **Sortie pour un soin** : l'infirmière scanne la boîte de compresses ; le logiciel propose le lot au péremption le plus proche (FEFO), quantité 1 par défaut, validation en un clic. Aucune information patient n'est demandée.
4. **Produit entamé périmé ou cassé** : sortie avec motif « Périmé », « Casse », « Perte ».
5. **Vaccins au frigo** : à l'ouverture du cabinet, vérification de la liste des produits « chaîne du froid » ; un relevé de température facultatif peut être consigné (COULD).
6. **Trousse d'urgence** : tous les mois, le praticien lance le contrôle de la trousse : liste attendue, quantité présente, péremptions, validation signée par l'utilisateur.
7. **Inventaire mensuel** : la secrétaire ouvre une session d'inventaire, compte par emplacement (scan ou saisie), le logiciel affiche les écarts, elle valide ; des mouvements de régularisation sont créés.
8. **Fin de semaine — commande** : export de la « liste à commander » en PDF/Excel (produits sous seuil, quantité suggérée), envoyée au fournisseur par le moyen habituel du cabinet.

### 1.3 Cas d'usage principaux

| Id | Cas d'usage | Acteur |
|---|---|---|
| CU1 | Consulter le tableau de bord et les alertes | Tous |
| CU2 | Entrée de stock (livraison) avec lot et péremption | Utilisateur |
| CU3 | Sortie de stock (soin, périmé, casse) | Utilisateur |
| CU4 | Transfert entre emplacements | Utilisateur |
| CU5 | Inventaire (comptage et régularisation) | Utilisateur |
| CU6 | Contrôle d'une trousse/chariot d'urgence | Utilisateur |
| CU7 | Gestion du catalogue produits | Admin (modification), utilisateur (création rapide si autorisée) |
| CU8 | Export liste à commander / inventaire | Tous |
| CU9 | Gestion des comptes, paramètres, alertes e-mail, sauvegarde | Admin |
| CU10 | Consultation du journal d'audit | Admin |

## 2. Besoins spécifiques au cabinet médical

| Besoin | Description | Traitement |
|---|---|---|
| Trousse / chariot d'urgence | Emplacement de type « trousse d'urgence » avec une liste de contenu attendu (produit, quantité cible). Contrôle périodique (défaut mensuel). | EF-60 à EF-63 |
| Chaîne du froid | Produits marqués « à conserver au frais (2-8 °C) » : vaccins, insulines, collyres, etc. Doivent être affectés à un emplacement de type « frigo ». Alerte si un produit froid est placé hors frigo. | EF-64, EF-65 |
| Stupéfiants | Hors périmètre : la gestion des stupéfiants (registre, comptabilité spécifique, coffre) relève d'une réglementation stricte (Code de la santé publique). Le logiciel ne se substitue pas au registre officiel. Un produit peut être marqué « stupéfiant » : avertissement affiché lors de la création et dans les exports. | EF-66 |
| Échantillons | Produits marqués « échantillon / don » : non commandables, exclus de la liste à commander, péremption suivie normalement. | EF-67 |
| Emplacements multiples | Salle de soin, réserve, frigo, trousse de visite à domicile, trousse d'urgence, local ménage. Stock suivi par lot ET par emplacement. | EF-30 à EF-34 |
| Unités et conditionnements | Unité de stock (boîte, flacon, ampoule, unité, litre) et conditionnement (une boîte de 10 ampoules). Possibilité d'entrer en boîte et de sortir à l'unité (conversion). | EF-14, EF-15 |
| Produits non médicaux | Hygiène et ménager : pas de lot ni péremption obligatoire (configurable par catégorie). | EF-12 |
| Absence de donnée patient | Aucun champ patient, aucun champ commentaire libre sur les sorties (motifs prédéfinis uniquement, plus une note courte avec avertissement). | EF-92 |

Avertissement réglementaire (affiché dans l'application, page « À propos ») : le logiciel est un outil d'aide à la gestion de stock ; il ne constitue pas un dispositif médical, ne remplace pas la traçabilité réglementaire des stupéfiants ni des produits sanguins et n'engage pas son éditeur sur la conformité du cabinet.

## 3. Exigences fonctionnelles

Priorités : MUST (indispensable V1), SHOULD (important V1, peut glisser en V1.1), COULD (souhaitable).

### 3.1 Produits (catalogue)

| Id | Exigence | Priorité | Critère d'acceptation |
|---|---|---|---|
| EF-10 | Créer, modifier, archiver un produit : nom, catégorie, code-barres (0..n), unité, seuil d'alerte, fournisseur (texte libre), notes. | MUST | Un produit créé apparaît dans la liste et la recherche en < 1 s ; archivé, il disparaît des listes par défaut mais l'historique est conservé. |
| EF-11 | Catégories prédéfinies et modifiables : Médicament, Consommable médical, Hygiène, Ménager, Vaccin, Autre. | MUST | 6 catégories présentes à l'installation ; l'admin peut en ajouter/renommer. |
| EF-12 | Par produit : drapeaux « suivi par lot », « péremption obligatoire », « chaîne du froid », « stupéfiant », « échantillon ». Valeurs par défaut selon catégorie. | MUST | Un produit « suivi par lot » refuse une entrée sans lot ni date si « péremption obligatoire ». |
| EF-13 | Un produit peut avoir plusieurs codes-barres (GTIN/EAN-13, EAN-8, CIP13, code interne). Unicité d'un code-barres sur tous les produits actifs. | MUST | Saisir un code déjà utilisé affiche le produit existant et refuse le doublon. |
| EF-14 | Unité de stock et conditionnement (ex. 1 boîte = 10 unités). | SHOULD | Entrée de 2 boîtes de 10 donne un stock de 20 unités si l'unité de stock est « unité ». |
| EF-15 | Seuils : seuil bas (quantité) et quantité cible de réassort, exprimés dans l'unité de stock. | MUST | La liste à commander propose cible − stock total pour tout produit sous seuil. |
| EF-16 | Recherche par nom, code-barres, catégorie ; filtres emplacement, état d'alerte. | MUST | Recherche tolérante aux accents et à la casse ; résultats < 500 ms pour 5 000 produits. |
| EF-17 | Import initial des produits depuis un fichier Excel/CSV (modèle fourni). | SHOULD | Import de 500 lignes avec rapport d'erreurs ligne par ligne, sans import partiel silencieux. |
| EF-18 | Photo du produit. | COULD | Fichier ≤ 2 Mo, affiché en vignette. |

### 3.2 Scan code-barres

| Id | Exigence | Priorité | Critère d'acceptation |
|---|---|---|---|
| EF-20 | Lecture par douchette USB en émulation clavier : un champ « Scanner » est toujours ciblable et reconnaît la fin de saisie (touche Entrée). | MUST | Une douchette standard déclenche la recherche sans clic dans le champ depuis les écrans d'entrée/sortie. |
| EF-21 | Lecture par webcam du poste (navigateur) avec bouton « Scanner avec la caméra ». | MUST | Fonctionne sur Chrome, Firefox, Edge récents ; si la caméra est indisponible (contexte non sécurisé), message clair et repli sur saisie. |
| EF-22 | Formats : EAN-13, EAN-8, UPC-A, Code 128, Datamatrix GS1. | MUST (EAN-13/GTIN), SHOULD (Datamatrix) | Jeu de 20 codes de test (réels et générés) lus correctement. |
| EF-23 | Décodage GS1 : extraction de GTIN (AI 01), numéro de lot (AI 10), date de péremption (AI 17, format AAMMJJ, JJ=00 signifie dernier jour du mois), numéro de série (AI 21, conservé non affiché). Gestion du caractère séparateur FNC1/GS (ASCII 29) et des préfixes de symbologie (`]d2`). | SHOULD | Pour `01034009123456761726063010AB12` : GTIN `03400912345676`, péremption 30/06/2026, lot AB12 renseignés ; un GTIN à clé de contrôle fausse (ex. `…5678…`) est refusé (EF-25). |
| EF-24 | Correspondance GTIN : un GTIN-14 de Datamatrix est rapproché du code EAN-13/CIP13 enregistré (zéros de tête, indicateur de conditionnement). | SHOULD | Un produit enregistré par son EAN-13 est retrouvé par le GTIN-14 correspondant. |
| EF-25 | Contrôle de la clé de contrôle des GTIN ; scan invalide signalé sans planter. | MUST | Un code avec mauvaise clé affiche « Code illisible ou invalide » et un son/visuel d'erreur. |
| EF-26 | Produit inconnu après scan : proposer « Créer le produit » avec code pré-rempli. | MUST | Depuis l'écran d'entrée, 1 clic ouvre la fiche pré-remplie ; au retour, l'entrée reprend. |
| EF-27 | Retour sonore et visuel du scan (succès/échec) ; désactivable. | SHOULD | Message vert/rouge visible ≥ 2 s. |

### 3.3 Stock, lots et emplacements

| Id | Exigence | Priorité | Critère d'acceptation |
|---|---|---|---|
| EF-30 | Emplacements : créer/modifier/archiver ; type : salle de soin, réserve, frigo, trousse d'urgence, trousse de visite, autre. | MUST | 4 emplacements par défaut à l'installation (Salle de soin, Réserve, Frigo, Trousse de visite). |
| EF-31 | Le stock est suivi par (produit, lot, emplacement) ; le stock total d'un produit est la somme. | MUST | Total affiché = somme des lignes, vérifié par test automatisé. |
| EF-32 | Entrée de stock : produit, quantité, emplacement, lot et péremption (si requis), date de réception (défaut aujourd'hui). | MUST | Un mouvement `ENTREE` est créé ; le stock du lot augmente de la quantité. |
| EF-33 | Sortie de stock : produit, quantité, emplacement, motif (Soin, Périmé, Casse, Perte, Don, Autre). Lot choisi automatiquement par FEFO. | MUST | Avec 2 lots (péremption 10/2026 et 03/2027), la sortie de 1 prélève le lot 10/2026 ; l'utilisateur peut forcer un autre lot (avertissement). |
| EF-34 | Transfert entre emplacements, conservant lot et péremption. | MUST | Quantité transférée retirée de la source et ajoutée à la destination en un seul mouvement atomique. |
| EF-35 | Refus des sorties dépassant le stock disponible (pas de stock négatif). | MUST | Message « Stock insuffisant : X disponibles » ; aucun mouvement créé. |
| EF-36 | FEFO : à date de péremption égale, ordre d'entrée le plus ancien d'abord ; lots sans date en dernier ; lots périmés exclus de la sélection automatique (sortie vers « Périmé » uniquement). | MUST | Test automatisé sur 6 scénarios d'ordre. |
| EF-37 | Annulation d'un mouvement : par mouvement inverse tracé (jamais de suppression) ; réservée à l'auteur dans les 24 h ou à l'admin. | SHOULD | Le mouvement original reste visible, lié à son annulation. |
| EF-38 | Historique des mouvements filtrable (produit, date, utilisateur, type). | MUST | Filtre par période renvoie les mouvements concernés ; export possible. |
| EF-39 | Saisie rapide par lot de plusieurs lignes (réception d'une livraison complète). | SHOULD | 10 lignes saisies et validées en une seule transaction. |

### 3.4 Inventaire

| Id | Exigence | Priorité | Critère d'acceptation |
|---|---|---|---|
| EF-40 | Session d'inventaire par emplacement (ou global) : saisie/scan des quantités comptées par produit et lot. | MUST | Une session en cours survit à la fermeture du navigateur. |
| EF-41 | Écran d'écarts (théorique, compté, écart) avant validation. | MUST | Seules les lignes divergentes sont mises en évidence. |
| EF-42 | Validation : création de mouvements `REGULARISATION` avec motif « Inventaire » ; verrouillage de la session. | MUST | Après validation, stock = quantité comptée ; session non modifiable. |
| EF-43 | Les produits non comptés ne sont pas modifiés (option « considérer non comptés comme zéro », décochée par défaut, confirmation explicite). | SHOULD | Avertissement avant application. |

### 3.5 Trousse d'urgence, chaîne du froid et marquages

| Id | Exigence | Priorité | Critère d'acceptation |
|---|---|---|---|
| EF-60 | Définir une liste de contenu attendu par emplacement de type trousse/chariot d'urgence (produit, quantité cible). | MUST | Liste modifiable par l'admin ; historisée dans le journal. |
| EF-61 | Contrôle périodique : écran de contrôle avec attendu vs présent, péremptions, validation datée et signée (utilisateur). Périodicité configurable (défaut 30 jours). | MUST | Après validation, la date du dernier contrôle est visible ; trousse sans contrôle dans la période = alerte. |
| EF-62 | Ligne manquante ou périmée dans la trousse : alerte dédiée et ajout automatique à la liste à commander. | SHOULD | Produit manquant (quantité < cible) apparaît dans la liste à commander. |
| EF-63 | Remplacement guidé : sortie d'un produit périmé de la trousse et entrée du remplaçant en une opération. | COULD | — |
| EF-64 | Les produits « chaîne du froid » sont repérés par une icône flocon dans toutes les listes. | MUST | Icône présente sur tableau de bord, listes, exports. |
| EF-65 | Alerte si un lot froid est enregistré dans un emplacement qui n'est pas de type frigo. | SHOULD | Message d'avertissement bloquant à confirmer. |
| EF-66 | Marquage « stupéfiant » : bandeau d'avertissement réglementaire à la création du produit et mention dans les exports. Pas de fonction de registre. | MUST | Texte d'avertissement présent aux 3 endroits. |
| EF-67 | Marquage « échantillon » : exclu de la liste à commander. | SHOULD | — |
| EF-68 | Relevé de température du frigo (saisie manuelle min/max du jour). | COULD | — |

### 3.6 Alertes et notifications

| Id | Exigence | Priorité | Critère d'acceptation |
|---|---|---|---|
| EF-70 | Alertes calculées pour : Rupture, Stock bas, Péremption proche (3 paliers), Périmé, Contrôle trousse en retard. Règles détaillées au § 5. | MUST | Chaque règle couverte par un test automatisé. |
| EF-71 | Affichage des alertes sur le tableau de bord, triées par gravité, avec action directe (ex. « Voir les lots »). | MUST | Un clic mène à la fiche concernée. |
| EF-72 | Paliers de péremption configurables par l'admin (défaut 90/30/7 jours, de 1 à 4 paliers). | MUST | Modifier en 60/15/3 change immédiatement les alertes. |
| EF-73 | E-mail optionnel DÉSACTIVÉ par défaut ; configuration par l'admin : adresse(s) destinataire(s), serveur SMTP (hôte, port, chiffrement, identifiants), heure d'envoi. | MUST | Tant que non activé, aucun paquet SMTP n'est émis. |
| EF-74 | Bouton « Envoyer un e-mail de test » avec résultat explicite (succès/erreur lisible). | MUST | Erreur SMTP affichée sans révéler le mot de passe. |
| EF-75 | Récapitulatif quotidien unique (pas un e-mail par alerte), envoyé seulement s'il y a au moins une alerte à signaler. | MUST | Voir § 5.4. |
| EF-76 | Identifiants SMTP stockés chiffrés ; adresse destinataire saisie par le propriétaire, jamais transmise ailleurs. | MUST | Aucun identifiant en clair en base ou dans les journaux. |
| EF-77 | Fonctionnement sans Internet : alertes à l'écran toujours disponibles ; échec d'envoi e-mail non bloquant, nouvelle tentative au prochain cycle. | MUST | Débrancher le réseau n'empêche pas l'usage ; échec visible dans l'écran Paramètres. |
| EF-78 | Indicateur visuel (pastille avec nombre) des alertes actives dans la barre de navigation. | SHOULD | — |

### 3.7 Exports

| Id | Exigence | Priorité | Critère d'acceptation |
|---|---|---|---|
| EF-80 | Export Excel (.xlsx) et PDF de l'inventaire courant : produit, catégorie, emplacement, lot, péremption, quantité, état. | MUST | Fichier ouvrable par Excel/LibreOffice et lecteur PDF ; 1 000 lignes en < 10 s. |
| EF-81 | Export « liste à commander » : produit, stock actuel, seuil, cible, quantité suggérée, fournisseur ; groupé par fournisseur. | MUST | Quantité suggérée = cible − stock total (arrondie au conditionnement). |
| EF-82 | Export de l'historique des mouvements et du journal d'audit (Excel/CSV), admin. | SHOULD | Filtres de l'écran respectés. |
| EF-83 | En-tête des exports : nom du cabinet, date/heure, utilisateur ; pied de page avec avertissement stupéfiants si concerné. | SHOULD | — |
| EF-84 | PDF lisible en noir et blanc (ne pas reposer uniquement sur la couleur). | SHOULD | Vérifié en impression monochrome. |

### 3.8 Comptes, rôles, audit, paramètres

| Id | Exigence | Priorité | Critère d'acceptation |
|---|---|---|---|
| EF-90 | Comptes nominatifs : identifiant, nom affiché, mot de passe, rôle (admin / utilisateur), actif/désactivé. | MUST | Un compte désactivé ne peut plus se connecter mais son historique est conservé. |
| EF-91 | Rôles : `utilisateur` = consulter, entrées, sorties, transferts, inventaire, contrôles, exports. `admin` = tout + catalogue (modification), comptes, paramètres, alertes, sauvegarde, audit, annulation de mouvements. | MUST | Matrice de droits testée automatiquement (utilisateur reçoit 403 sur les routes admin). |
| EF-92 | Aucune donnée patient : aucun champ nominatif patient ; les notes libres affichent « Ne saisissez aucun nom ou information sur un patient » ; la longueur des notes est limitée (140 caractères). | MUST | Revue du modèle de données : aucune entité patient ; avertissement visible. |
| EF-93 | Journal d'audit immuable (ajout seul) : date/heure, utilisateur, action, objet, valeurs avant/après pour les modifications, adresse IP du poste. Couvre connexions (réussies/échouées), mouvements, modifications de catalogue/paramètres/comptes, exports, sauvegardes. | MUST | Aucune interface ni API ne permet de modifier ou supprimer une entrée. |
| EF-94 | Consultation du journal par l'admin avec filtres (utilisateur, période, type d'action). | MUST | — |
| EF-95 | Au premier lancement, assistant de configuration : création du compte admin, nom du cabinet, emplacements par défaut. | MUST | Installation à usage → tableau de bord en moins de 5 minutes. |
| EF-96 | Changement de mot de passe par l'utilisateur ; réinitialisation par l'admin (mot de passe temporaire à changer). | MUST | — |
| EF-97 | Déconnexion automatique après inactivité (défaut 30 min, configurable). | SHOULD | — |
| EF-98 | Paramètres : nom du cabinet, paliers, périodicité trousse, e-mail, fuseau horaire (défaut Europe/Paris). | MUST | — |
| EF-99 | Sauvegarde/restauration depuis l'interface (voir § 6.4). | MUST | — |

## 4. Modèle de données métier (sans SQL)

### 4.1 Entités

| Entité | Attributs clés | Remarques |
|---|---|---|
| **Utilisateur** | id, identifiant, nom affiché, hash du mot de passe, rôle, actif, date de création, dernière connexion, mot de passe à changer | Seule entité contenant des données personnelles (RGPD) |
| **Catégorie** | id, nom, suivi par lot par défaut, péremption obligatoire par défaut | |
| **Produit** | id, nom, catégorie, unité de stock, taille de conditionnement, seuil bas, quantité cible, fournisseur, suivi par lot, péremption obligatoire, chaîne du froid, stupéfiant, échantillon, archivé, notes | |
| **CodeBarres** | id, produit, valeur, type (EAN13, EAN8, CIP13, GTIN14, interne) | Unique parmi produits actifs |
| **Emplacement** | id, nom, type, archivé, périodicité de contrôle (trousse), date du dernier contrôle | |
| **Lot** | id, produit, numéro de lot, date de péremption (optionnelle), date de première réception | Unicité (produit, numéro de lot, péremption) |
| **StockLigne** | produit, lot, emplacement, quantité | Quantité ≥ 0, dérivée/validée par les mouvements |
| **Mouvement** | id, date/heure, type (ENTREE, SORTIE, TRANSFERT, REGULARISATION, ANNULATION), produit, lot, emplacement source, emplacement destination, quantité, motif, note courte, utilisateur, mouvement annulé (réf.), session d'inventaire (réf.) | Jamais supprimé |
| **SessionInventaire** | id, emplacement (ou global), état (en cours, validée), créée par, validée par, dates | |
| **LigneInventaire** | session, produit, lot, quantité théorique, quantité comptée | |
| **ContenuAttenduTrousse** | emplacement, produit, quantité cible | |
| **ControleTrousse** | id, emplacement, date, utilisateur, résultat global, lignes (produit, attendu, présent, conforme) | |
| **Alerte** | id, type, produit/lot/emplacement concerné, palier, état (active, résolue), première détection, dernière détection, dernier envoi e-mail | Calculée puis persistée pour la déduplication |
| **Parametre** | clé, valeur (nom cabinet, paliers, SMTP chiffré, heure d'envoi, etc.) | |
| **JournalAudit** | id, date/heure, utilisateur, action, type d'objet, id d'objet, avant, après, adresse IP | Ajout seul |
| **ReleveTemperature** (COULD) | emplacement, date, min, max, utilisateur | |

### 4.2 Relations

- Catégorie 1—n Produit ; Produit 1—n CodeBarres ; Produit 1—n Lot.
- Lot, Emplacement → StockLigne (n—n porteuse de quantité).
- Mouvement référence Produit, Lot, Emplacement(s), Utilisateur ; un Mouvement d'annulation référence le Mouvement annulé.
- SessionInventaire 1—n LigneInventaire ; sa validation génère des Mouvements de régularisation.
- Emplacement (trousse) 1—n ContenuAttenduTrousse ; Emplacement 1—n ControleTrousse.
- Alerte référence Produit/Lot/Emplacement ; JournalAudit référence Utilisateur.

### 4.3 Invariants

1. Quantité d'une StockLigne ≥ 0 en toutes circonstances.
2. Chaque modification de quantité résulte d'un Mouvement (traçabilité complète).
3. Un lot appartient à un seul produit.
4. Aucune entité ne contient de donnée patient.
5. Les dates de péremption sont stockées sans heure (jour) ; un lot est valable jusqu'à la fin du jour indiqué.

## 5. Règles des alertes

### 5.1 Définitions et calculs

Date de référence `J` = date du jour au fuseau du cabinet. Quantité d'un produit `Q` = somme des quantités des lots non périmés, tous emplacements (hors lots périmés, qui ne sont plus utilisables).

| Alerte | Condition | Gravité |
|---|---|---|
| **Rupture** | `Q = 0` pour un produit actif suivi (seuil bas > 0 ou ayant déjà eu du stock) | Critique (rouge) |
| **Stock bas** | `0 < Q ≤ seuil bas` | Avertissement (orange) |
| **Périmé** | Lot avec quantité > 0 et `péremption < J` (périmé à partir du lendemain de la date indiquée) | Critique (rouge) |
| **Péremption proche** | Lot avec quantité > 0, `J ≤ péremption ≤ J + palier` ; le palier retenu est le plus petit applicable (par défaut 90, 30, 7 jours) | 90 j : information (jaune), 30 j : avertissement (orange), 7 j : critique (rouge) |
| **Contrôle trousse en retard** | `J − date du dernier contrôle > périodicité` (ou jamais contrôlée) | Avertissement |

Précisions :
- Un lot dont la date vaut `J` est « expire aujourd'hui » (palier le plus bas, critique) ; il est périmé dès `J + 1`.
- Un lot sans date de péremption ne génère jamais d'alerte de péremption.
- Les produits archivés, ou marqués « échantillon » pour les alertes de stock (rupture/bas), sont exclus.
- Un produit n'ayant aucun seuil défini (seuil bas = 0) génère uniquement « Rupture » si son stock est nul après avoir été > 0.
- La sévérité d'une alerte de péremption s'aggrave en franchissant un palier (90 → 30 → 7 → périmé).

### 5.2 Déduplication

- Une alerte est identifiée par la clé `(type, produit, lot si applicable, emplacement si applicable)`. Un seul enregistrement actif par clé.
- Franchir un palier de péremption met à jour l'alerte existante (nouveau palier, gravité) ; cela compte comme un changement d'état à notifier.
- Une alerte passe à « résolue » dès que la condition disparaît (réapprovisionnement, sortie du lot, nouvelle date) ; si la condition réapparaît, une nouvelle alerte est créée.
- Recalcul : après chaque mouvement concerné, au démarrage du logiciel, et une fois par jour (00:05 heure locale).

### 5.3 Alertes à l'écran

Toujours actives. Elles sont regroupées par gravité sur le tableau de bord, avec compteurs et accès par un clic.

### 5.4 Récapitulatif e-mail quotidien

| Règle | Valeur |
|---|---|
| Activation | Désactivée par défaut ; activée par l'admin avec adresse(s) destinataire(s) |
| Fréquence | 1 e-mail par jour à l'heure choisie (défaut 07:30) |
| Envoi conditionnel | Envoyé seulement s'il existe au moins une alerte NOUVELLE ou AGGRAVÉE depuis le dernier envoi, ou un rappel hebdomadaire (le lundi) des alertes critiques toujours actives |
| Contenu | Sujet « [Nom du cabinet] Stock : X alerte(s) dont Y critique(s) » ; sections Périmés, Ruptures, Péremptions proches (par palier), Stocks bas, Trousses ; maximum 50 lignes puis lien « et N autres » vers le tableau de bord |
| Données | Noms de produits, lots, quantités, dates uniquement. Aucune donnée patient (il n'en existe pas) |
| Échec | Nouvelle tentative au prochain cycle (3 tentatives espacées de 15 min dans la journée) ; erreur consignée et visible dans Paramètres et le journal d'audit |
| Lien | URL locale du logiciel (nécessite d'être sur le réseau du cabinet) |

## 6. Exigences non fonctionnelles

### 6.1 Sécurité (cible OWASP ASVS niveau 2)

| Id | Exigence |
|---|---|
| ENF-01 | Mots de passe hachés avec un algorithme adapté (Argon2id ou bcrypt coût ≥ 12) ; longueur minimale 12 caractères, vérification contre une liste de mots de passe courants, pas de règle de composition imposée. |
| ENF-02 | Protection contre la force brute : verrouillage temporaire progressif après 5 échecs ; échecs consignés dans l'audit. |
| ENF-03 | Sessions : cookie `HttpOnly`, `SameSite=Strict`, `Secure` si HTTPS ; identifiant régénéré à la connexion ; expiration absolue et par inactivité. |
| ENF-04 | Protection CSRF sur toutes les actions modifiantes ; contrôle d'autorisation côté serveur à chaque requête (aucune confiance dans l'interface). |
| ENF-05 | Validation stricte des entrées côté serveur, requêtes paramétrées, encodage de sortie contre XSS, en-têtes de sécurité (CSP, X-Content-Type-Options, frame-ancestors). |
| ENF-06 | Pas de mot de passe par défaut : le compte admin est créé au premier lancement. |
| ENF-07 | HTTPS local recommandé (certificat auto-signé généré ou fourni) ; indispensable pour la webcam sur les autres postes du réseau (contexte sécurisé du navigateur). Documentation pas-à-pas pour installer le certificat sur les postes. |
| ENF-08 | Écoute par défaut sur le réseau local uniquement ; jamais exposé à Internet (documentation explicite, avertissement si une adresse publique est détectée). |
| ENF-09 | Secrets (SMTP, clé de session) chiffrés ou protégés par les droits du système de fichiers ; jamais écrits dans les journaux. |
| ENF-10 | Dépendances minimales, vérifiées (audit automatisé des vulnérabilités en CI) ; publication de sommes de contrôle et signature des versions. |
| ENF-11 | Sauvegardes chiffrables par mot de passe (option). |
| ENF-12 | Journalisation applicative sans donnée sensible, rotation des journaux. |

### 6.2 RGPD

- Aucune donnée de santé ni donnée patient : le logiciel gère des produits et des quantités.
- Seules données personnelles : comptes utilisateurs (identifiant, nom affiché, éventuellement e-mail destinataire des alertes, adresse IP dans l'audit). Base légale : intérêt légitime du cabinet (sécurité, traçabilité).
- Le cabinet reste responsable de traitement ; les données ne quittent pas le poste (aucune télémétrie, aucune requête sortante hors SMTP optionnel configuré par l'admin).
- Durée de conservation de l'audit configurable (défaut 3 ans, puis purge automatique contrôlée par l'admin) ; anonymisation d'un compte supprimé (le nom devient « Ancien utilisateur #n » dans l'historique).
- Documentation fournie : fiche de registre des traitements pré-remplie, mention d'information à remettre aux utilisateurs.
- Droits d'accès/rectification/effacement exercables par l'admin (export des données d'un compte, anonymisation).

### 6.3 Accessibilité et ergonomie

| Id | Exigence |
|---|---|
| ENF-20 | Conformité visée RGAA 4.x / WCAG 2.2 niveau AA : contrastes ≥ 4,5:1, navigation complète au clavier, focus visible, libellés de formulaires, messages d'erreur associés aux champs, cibles tactiles ≥ 24×24 px (WCAG 2.5.8), structure sémantique, lecteurs d'écran (NVDA) compatibles. |
| ENF-21 | Aucune information portée uniquement par la couleur : chaque alerte a une icône et un libellé texte. |
| ENF-22 | Texte agrandissable jusqu'à 200 % sans perte de contenu ; interface responsive (PC, tablette). |
| ENF-23 | Langage simple en français, sans jargon technique, messages d'erreur indiquant quoi faire. |
| ENF-24 | Aide contextuelle courte (infobulles) ; écran « Premiers pas » ; mode sombre COULD. |
| ENF-25 | Déclaration d'accessibilité fournie avec le logiciel (état de conformité réel). |

### 6.4 Sauvegarde et restauration

| Id | Exigence | Priorité |
|---|---|---|
| ENF-30 | Sauvegarde manuelle en un clic (fichier unique daté, contenant base et paramètres) téléchargeable. | MUST |
| ENF-31 | Sauvegarde automatique quotidienne (défaut) vers un dossier choisi par l'admin (clé USB, NAS), conservation des N dernières (défaut 14). | MUST |
| ENF-32 | Restauration depuis l'interface avec confirmation, vérification d'intégrité du fichier, sauvegarde préalable automatique de l'état courant. | MUST |
| ENF-33 | Rappel à l'écran si aucune sauvegarde externe depuis plus de 7 jours. | SHOULD |
| ENF-34 | Mise à jour du logiciel sans perte de données, avec migration automatique de la base et sauvegarde préalable. | MUST |
| ENF-35 | Procédure de restauration testée et documentée (RTO cible < 30 min, RPO cible 24 h). | MUST |

### 6.5 Performance et capacité

- Dimensionnement : jusqu'à 5 000 produits, 20 000 lots, 500 000 mouvements, 10 utilisateurs simultanés.
- Affichage du tableau de bord < 1 s ; recherche < 500 ms ; enregistrement d'un mouvement < 300 ms sur PC de bureau standard (4 Go de RAM, disque classique).
- Empreinte : < 300 Mo de RAM au repos, < 500 Mo de disque hors données.
- Démarrage du service < 15 s.

### 6.6 Installation, plateformes et exploitation

- Systèmes pris en charge : Windows 10/11, macOS (2 dernières versions majeures), Linux (Debian/Ubuntu, 64 bits).
- Installation en moins de 10 minutes sans compétence technique : installateur (ou archive autonome) incluant ses dépendances ; aucun serveur de base de données externe à installer (base embarquée de type fichier).
- Démarrage automatique en service au démarrage du PC ; raccourci « Ouvrir le stock » ; adresse affichée et mémorisable (ex. `https://stock-cabinet.local` ou adresse IP fixe documentée).
- Fonctionnement entièrement HORS Internet : aucune ressource externe (polices, scripts, CDN) ; Internet n'est utile que pour l'envoi d'e-mail optionnel et le téléchargement des mises à jour.
- Navigateurs : versions récentes de Chrome, Edge, Firefox, Safari.
- Pare-feu : documentation de l'ouverture du port local sur le PC hôte.
- Langue : interface 100 % française (textes externalisés pour permettre d'autres langues plus tard) ; formats de date JJ/MM/AAAA, nombres à virgule ; fuseau Europe/Paris.
- Licence libre (recommandation : AGPL-3.0 ou GPL-3.0, à trancher), code public, documentation utilisateur et administrateur en français.
- Qualité : tests automatisés des règles métier (FEFO, alertes, décodage GS1) ; couverture ≥ 80 % sur le cœur métier.

## 7. Écrans à prévoir

### 7.1 Tableau de bord (écran prioritaire)

Objectif : comprendre l'état du stock en 5 secondes, sans formation.

| Zone | Contenu |
|---|---|
| Bandeau haut | Nom du cabinet, utilisateur connecté, pastille d'alertes, déconnexion |
| Gros boutons d'action (toujours visibles) | « Entrée de stock », « Sortie de stock », « Scanner », « Inventaire » |
| Cartes de synthèse (4) | Périmés (rouge), Ruptures (rouge), Stocks bas (orange), Péremptions proches (orange/jaune). Chaque carte : nombre + libellé + icône ; clic = liste filtrée |
| Liste « À traiter aujourd'hui » | 10 alertes les plus graves avec produit, lot, emplacement, échéance (« expire dans 6 jours »), bouton d'action |
| Trousses d'urgence | État par trousse : « Contrôlée le JJ/MM — OK » ou « Contrôle en retard de N jours » |
| Chaîne du froid | Lots froids proches de péremption ; icône flocon |
| Recherche globale | Champ unique « Rechercher un produit ou scanner un code » |
| Pied de page | Date de la dernière sauvegarde, avertissement si ancienne |

Règles : max 4 couleurs sémantiques ; pas de graphique complexe ; texte ≥ 16 px ; tout fonctionne au clavier.

### 7.2 Autres écrans

| Écran | Contenu | Rôle |
|---|---|---|
| Connexion | Identifiant, mot de passe, message d'erreur neutre | Tous |
| Assistant de premier lancement | Création admin, nom du cabinet, emplacements, test des alertes | Admin |
| Entrée de stock | Champ scan/recherche, produit, quantité, emplacement, lot, péremption (pré-remplis par Datamatrix), liste des lignes de la livraison, validation | Utilisateur |
| Sortie de stock | Scan/recherche, quantité, motif, lot proposé FEFO (modifiable), emplacement, confirmation visible | Utilisateur |
| Transfert | Produit, lot, quantité, source, destination | Utilisateur |
| Liste des produits | Tableau filtrable (catégorie, état, emplacement), stock total, état par pastille + libellé, export | Tous |
| Fiche produit | Informations, codes-barres, seuils, drapeaux (froid, stupéfiant, échantillon), stock par lot/emplacement, historique des mouvements, boutons Entrée/Sortie | Tous (modif. admin) |
| Lots et péremptions | Liste triée par date de péremption avec paliers colorés + texte | Tous |
| Alertes | Liste complète, filtres par type et gravité, historique des résolues | Tous |
| Inventaire | Choix du périmètre, comptage (scan/saisie), écran d'écarts, validation | Utilisateur |
| Trousses d'urgence | Liste des trousses, contenu attendu (admin), écran de contrôle, historique des contrôles | Utilisateur / admin |
| Liste à commander | Produits à réapprovisionner groupés par fournisseur, quantités modifiables, export PDF/Excel | Tous |
| Historique des mouvements | Filtres, export, annulation (selon droits) | Tous |
| Emplacements | Création/édition, type | Admin |
| Catalogue (catégories, import) | Gestion des catégories, import CSV/Excel | Admin |
| Utilisateurs | Création, rôle, activation, réinitialisation du mot de passe | Admin |
| Journal d'audit | Filtres, export | Admin |
| Paramètres | Cabinet, paliers, périodicité trousse, e-mail (activation, SMTP, test, heure), sessions, fuseau | Admin |
| Sauvegarde / restauration | Sauvegarde manuelle, planification, liste des sauvegardes, restauration | Admin |
| Mon compte | Changement de mot de passe, préférences d'affichage | Tous |
| À propos / aide | Version, licence, avertissement réglementaire, documentation, déclaration d'accessibilité | Tous |

## 8. Hors périmètre et risques

### 8.1 Hors périmètre V1

- Toute donnée patient, dossier patient, traçabilité nominative des soins ou des vaccins administrés.
- Registre réglementaire des stupéfiants, traçabilité des produits sanguins, pharmacovigilance.
- Intégration aux logiciels de gestion de cabinet (LGC) ou à la carte Vitale.
- Application mobile native, accès depuis Internet, multi-cabinets, synchronisation cloud.
- Gestion comptable (prix d'achat, TVA, valorisation du stock) ; facturation.
- Gestion de la température par capteurs connectés.
- **V2** : référencement des produits sur un site type / catalogue en ligne ; commandes fournisseurs automatisées (envoi, suivi, réception).

### 8.2 Risques et parades

| Risque | Impact | Parade |
|---|---|---|
| Webcam inutilisable sur les postes distants sans HTTPS | Scan caméra indisponible | HTTPS local documenté avec certificat auto-signé ; douchette USB comme chemin principal |
| Variabilité des Datamatrix (lots, dates, séparateurs, produits sans Datamatrix) | Pré-remplissage faux ou absent | Décodeur testé sur jeu réel ; confirmation visuelle avant validation ; saisie manuelle toujours possible |
| Perte de données (panne du PC, disque) | Perte de l'historique | Sauvegarde automatique quotidienne externe, rappel à l'écran, restauration testée |
| Utilisateurs saisissant des données patient dans les notes | Non-conformité RGPD | Notes courtes, avertissement, pas de champ libre long, consigne dans la documentation |
| Confusion avec un outil réglementaire (stupéfiants, traçabilité) | Responsabilité du cabinet | Avertissement à l'écran, dans les exports et la documentation |
| Réseau local exposé ou mal protégé | Accès non autorisé | Comptes obligatoires, écoute LAN seulement, avertissement exposition Internet, mots de passe robustes |
| Écarts de stock dus au non-enregistrement des sorties | Alertes fausses | Saisie de sortie ultra-rapide (scan + 1 clic), inventaire mensuel facilité, indicateur de fraîcheur d'inventaire |
| Installation trop technique pour le cabinet | Abandon | Installateur autonome par système, assistant de premier lancement, test d'installation par un non-technicien |
| Fatigue d'alerte (trop de notifications) | Alertes ignorées | Récapitulatif quotidien unique, déduplication, paliers configurables |
| Accessibilité insuffisante | Exclusion d'utilisateurs | Audit RGAA en cours de développement, tests clavier et lecteur d'écran |
| Mainteneur unique d'un projet libre | Pérennité | Documentation d'architecture, formats d'export ouverts, licence copyleft |

### 8.3 Questions ouvertes pour le client

1. Besoin d'un seuil en jours de consommation plutôt qu'en quantité fixe ? (proposé : quantité fixe en V1)
2. Le contrôle de trousse doit-il être signé par un second utilisateur ?
3. Les utilisateurs simples peuvent-ils créer un produit, ou seulement l'admin ?
4. Conservation souhaitée de l'historique des mouvements (défaut : illimitée) et de l'audit (défaut : 3 ans).
5. Licence retenue (AGPL-3.0 vs GPL-3.0 vs MIT).

### 8.4 Décisions du client (27/11/2026)

1. Seuil : quantité fixe en V1.
2. Contrôle de trousse : validation par une seule personne (nom + date tracés).
3. Tout utilisateur peut créer/modifier un produit ; suppression réservée à l'admin ; tout est audité.
4. Mouvements : conservation illimitée ; journal d'audit : 3 ans.
5. Licence : AGPL-3.0.

### 8.5 Exigence complémentaire du client : multi-plateforme et hors connexion (MUST)

- EF-100 : Le serveur s'installe et fonctionne à l'identique sur **Windows 10/11 et macOS** (Intel + Apple Silicon), Linux en bonus. Critère : paquet d'installation testé sur chaque OS.
- EF-101 : **Aucune dépendance à Internet** : sans connexion Internet, toutes les fonctions (stocks, péremptions, alertes, mouvements, exports) restent disponibles sur le réseau local et sur le poste serveur. Seul l'e-mail est différé (mis en file et renvoyé au retour de la connexion). Critère : test complet réseau Internet coupé.
- EF-102 : **Consultation hors ligne côté poste** : si le poste serveur ou le réseau local est indisponible, chaque navigateur ayant déjà ouvert l'appli affiche en lecture seule le dernier état connu (stocks, lots, dates de péremption, alertes recalculées localement à la date du jour, y compris les produits devenus périmés depuis), avec un bandeau « Hors ligne — données du JJ/MM HH:MM ». Aucune écriture hors ligne en V1. Critère : couper le serveur, recharger la page, données et alertes visibles.
- EF-103 : Les données en cache local du navigateur sont limitées au strict nécessaire (pas de mot de passe, pas de journal d'audit) et effacées à la déconnexion de l'utilisateur.

### 8.6 Accès à distance (exigence client)

- EF-110 : Interface responsive utilisable sur PC, téléphone et tablette (navigateur seul, PWA installable sur l'écran d'accueil).
- EF-111 : **Module d'accès distant intégré au logiciel** (aucun outil supplémentaire à installer par l'utilisateur, ni sur le poste serveur ni sur les appareils distants : un navigateur suffit). Désactivé par défaut, activé par l'admin en quelques clics depuis les Paramètres.
- EF-112 : Le trafic distant est chiffré de bout en bout (TLS) via un tunnel sortant établi par le logiciel (aucune ouverture de port sur la box).
- EF-113 : À distance : double authentification obligatoire (TOTP ou clé d'accès/passkey), appairage des appareils autorisés par QR code affiché dans le logiciel, révocation d'un appareil en un clic, limitation de débit renforcée, journal des connexions distantes, alerte e-mail à chaque nouvel appareil.
- EF-114 : Si le module distant est désactivé ou en panne, le fonctionnement local n'est pas affecté.

### 8.7 Décisions du client — phase 2 (27/11/2026)

1. Ordre : **cœur d'abord** (stocks, lots, alertes, scan, exports, hors ligne, sécurité + red team), puis accès distant et installateurs.
2. Accès distant : **doit rester 100 % gratuit** pour chaque cabinet (diffusion gratuite). La solution Tailscale Funnel n'est retenue que si elle est gratuite pour un usage professionnel ; sinon étudier une alternative gratuite en phase 2.
3. Signature macOS : reportée (procédure documentée d'ouverture manuelle).

### 8.8 Décision du client — accès distant (28/11/2026)

Accès à distance hors du cabinet **reporté** (étude : `docs/phase2-acces-distant-etude.md` — aucune solution tierce gratuite pour un usage professionnel avec chiffrement de bout en bout). En attendant, l'accès se fait depuis le Wi-Fi/réseau local du cabinet (PC, tablette, téléphone).
