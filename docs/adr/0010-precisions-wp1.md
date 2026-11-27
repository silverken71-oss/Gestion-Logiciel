# ADR 0010 — Précisions apportées par le lot Auth & HTTP (WP1)

- Statut : acceptée (27/11/2026, lot WP1)
- Concerne : `02-architecture.md` §4.2, §5.2–5.8, §8 ; fichiers socle `server/src/app.ts`,
  `server/test/helpers/test-app.ts`

## Décisions

1. **Branchement** : `buildApp` installe la sécurité HTTP réelle (`http/security.ts`) et l'utilise
   comme `SecurityHooks` par défaut (sessions, CSRF/Origin, audit `ACCESS_DENIED`) ; une option
   `security` explicite (tests des autres lots) la remplace. Nouvelle option `auth` (`AuthOptions` :
   hôtes servis, `allowPublic`, limiteurs, paramètres scrypt, magasin du jeton d'installation).
   `onProtoPoisoning`/`onConstructorPoisoning` passent à `error`.
2. **Ordre des gardes** (`onRequest`) : IP (403) → hôte (421) → limite globale 300/min/IP →
   limite connexion/installation 10/min et 100/h par IP → `Content-Length` annoncé (413).
   Exports : 10/min/utilisateur (`preHandler`). Changement de mot de passe : 5/min et 20/h par
   utilisateur. En-têtes §5.7 posés en `onSend` sur toutes les réponses, erreurs comprises.
3. **Origine servie** = `<schéma du listener>://<Host>` (Host déjà validé) ; `Referer` accepté à
   défaut d'`Origin` ; `Origin: null` ou absente des deux → 403 `ORIGIN_INVALID`.
4. **Changement de mot de passe** : mot de passe actuel faux → 400 `VALIDATION_ERROR`
   (`fields.currentPassword`) et non 401, pour ne pas déconnecter le client ; nouveau mot de passe
   identique à l'actuel refusé (422). La politique refuse aussi un mot de passe fait d'un seul
   caractère répété. Liste des mots de passe courants : SecLists 10k (MIT,
   `server/src/assets/common-passwords.LICENSE.txt`).
5. **Verrouillage** : un compte verrouillé reste refusé même avec le bon mot de passe ; le compteur
   `failed_logins` n'est remis à zéro qu'au succès, au déverrouillage admin, à la réinitialisation
   ou par `reset-admin` (paliers 15/30/60 min… 24 h tous les 5 échecs). Aucune migration requise.
6. **Comptes** : anonymisation → `username = '#ancien-<id>'` (préfixe `#` non saisissable, sans collision possible — RT-05), `display_name = 'Ancien utilisateur
   #<id>'`, hachage inutilisable, sessions révoquées ; un compte anonymisé est figé (409
   `IMMUTABLE`). Auto-anonymisation → 409 `CONFLICT`. Identifiant déjà pris → 409 `CONFLICT`.
7. **Installation** : jeton exigé hors boucle locale ET sur le canal distant ; sans magasin de
   jeton configuré, seule l'installation locale est possible. Les clés de sauvegarde sont confiées
   à WP7 via `setBackupKeyInitializer(app, () => Promise<{ recoveryCode, apply(tx, userId, now) }>)`
   (`prepareRecoveryMaterial()` hors transaction, `storeRecoveryMaterial(tx, …)` dans la
   transaction de l'installation) ; le code renvoyé par `/setup` est celui de WP7.
8. **CLI** (`server/src/cli.ts`) : `print-setup-token` et `reset-admin <identifiant>` (compte admin
   uniquement ; réactive, déverrouille, révoque les sessions ; audit `USER_PASSWORD_RESET`
   `{via:'cli'}`). Base attendue : `<data-dir>/stock.db`. `start`, `version`, `verify-backup`
   restent à brancher par WP7/WP10 ; le démarrage (WP10) doit appeler
   `createFileSetupTokenStore(dataDir).ensure()` tant qu'aucun compte n'existe et passer le magasin
   à `buildApp({ auth: { setupTokenStore } })`, et auditer `PUBLIC_EXPOSURE_WARNING` si
   `publicInterfaceAddresses()` n'est pas vide ou si `--allow-public` est passé.
9. **Tests** : `createTestApp` désactive la limite globale par IP (horloge figée) ; les autres
   limiteurs restent actifs.
