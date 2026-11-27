# ADR 0070 — Sauvegarde chiffrée, restauration et audit admin (WP7)

- Statut : acceptée (27/11/2026, lot WP7)
- Concerne : `02-architecture.md` §5.11, §5.12, §9.1 ; numéro pris dans la plage réservée au lot

## Contexte

Le §5.12 fixe les principes (`.gsbak`, X25519 + HKDF + AES-256-GCM, code de récupération,
restauration vérifiée avant remplacement) sans figer le format binaire ni la façon de remplacer la
base sous une connexion ouverte.

## Décisions

1. **Format `.gsbak` v1** (`server/src/crypto/backup-crypto.ts`) : `GSBAK1` | u32 | en-tête JSON
   en clair (date, version appli, nom du cabinet, version de schéma, empreinte de clé, clé publique
   éphémère, clé privée enveloppée) | blocs AES-256-GCM de 1 Mio. Clé = HKDF-SHA256(ECDH X25519).
   Nonce = compteur 64 bits + drapeau « dernier bloc » ; AAD = SHA-256(en-tête) + drapeau : toute
   altération, troncature, inversion de blocs ou modification de l'en-tête est détectée. Pas de
   compression : les tailles d'entrées sont bornées et vérifiées (manifest ≤ 64 Kio, master.key =
   32 o, base ≤ 4 Gio). Le nom du cabinet figure en clair dans l'en-tête (affiché avant saisie du
   code, `POST /backups/restore/upload`) ; il est authentifié au déchiffrement.
2. **Clé privée enveloppée** : scrypt (N = 2^17, r = 8, p = 1) du code de 25 caractères, puis
   AES-256-GCM. Paramètres lus d'un fichier non fiable bornés (N ≤ 2^18) contre le déni de service.
   Stockée dans `secrets.backup_private_key_wrapped` (chiffrée en plus par la clé maîtresse) et
   recopiée dans chaque en-tête : une sauvegarde se restaure sur un PC neuf avec le seul code.
3. **Sessions** retirées de la copie (`DELETE FROM sessions` sur le résultat de `VACUUM INTO`) et de
   nouveau à la restauration.
4. **Remplacement de la base** : `DbConnection.replaceFile(swap)` ferme la connexion, exécute les
   renommages, rouvre avec les mêmes PRAGMA (ajout minimal à `db/connection.ts`). La copie est
   intégralement contrôlée **et migrée** avant le remplacement ; la base courante est remise en place
   si la réouverture échoue. Une seule restauration à la fois ; 5 codes faux détruisent la zone de
   transit ; transit supprimé après 1 h.
5. **Clé maîtresse** : si la sauvegarde vient d'un autre poste, `master.key` est remplacée
   (l'ancienne conservée en `master.key.pre-restore-*`) et `Keystore.replaceMaster()` redérive les
   sous-clés ; le service d'audit relit sa clé à chaque appel.
6. **Chaîne d'audit** : une sauvegarde dont la chaîne est rompue est refusée à la restauration, sauf
   si la rupture était déjà consignée dans son manifest (`audit.ok = false`) au moment de la
   sauvegarde (on ne bloque jamais la sauvegarde elle-même : la donnée prime).
7. **Purge d'audit** : rétention lue dans `auditRetentionYears` avec plancher d'1 an ; préfixe
   uniquement, jamais la dernière entrée ; refusée si la chaîne est rompue ; précédée d'une
   sauvegarde `-purge` si les clés existent.
8. **`AppDeps.dataDir`** ajouté (défaut : dossier de la base) pour `backups/`, `tmp/`, `keys/`.
9. **Rotation du code** : exige le mot de passe courant. Vérification par défaut au format scrypt
   du §3 ; WP1 peut injecter la sienne (`BackupServiceOptions.verifyPassword`). Les anciennes
   sauvegardes restent liées à l'ancien code (indiqué sur la fiche de secours).

## RTO (restauration complète)

Sur un poste neuf : installation (< 10 min, WP10) → téléversement du `.gsbak` → saisie du code →
redémarrage implicite (réouverture de la base). Le traitement serveur d'une base de cabinet
(≤ 100 Mo) prend moins d'une minute ; **RTO visé < 30 min**, dominé par l'installation et la
récupération du fichier sur le support externe.

## Conséquences

- Intégrations attendues : WP1 (`POST /setup`) appelle `prepareRecoveryMaterial()` hors transaction
  puis `storeRecoveryMaterial(tx, …)` ; WP6 rend la fiche PDF depuis `buildRecoverySheet()` ;
  `main.ts` passe `preMigrationBackupHook()` à `migrate()` ; le planificateur appelle
  `autoBackupJob.run` à chaque tick et `cleanupStaging()` dans le ménage ; WP10 fournit URLs LAN et
  empreinte CA par `setSystemInfoProvider()`.
