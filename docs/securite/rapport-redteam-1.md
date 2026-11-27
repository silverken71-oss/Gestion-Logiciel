# Rapport de test d'intrusion n°1 (red team interne)

- **Cible** : `gestion-logiciel`, branche `claude/conception-v1` (socle WP0 + modules serveur WP1/WP4/WP7).
- **Périmètre** : serveur/API Fastify, base SQLite, cryptographie, sauvegarde/restauration, exports/imports, configuration, CI. Front exclu (non livré).
- **Référentiels** : OWASP ASVS 4.0.3 L2, OWASP Top 10, OWASP API Top 10.
- **Méthode** : revue de code offensive de `server/src` et `shared/src`, attaques dynamiques locales (127.0.0.1 uniquement, dossier de données jetable), `npm audit`, revue de la CI.
- **Date** : 2026-11-27.

> **Synthèse** : le socle est d'un niveau de robustesse élevé. Aucune vulnérabilité
> directement exploitable n'a été trouvée. Les contrôles clés (refus d'accès par défaut,
> CSRF/Origin, garde d'hôte/IP, anti-force brute, sérialisation des écritures, neutralisation
> des formules, validation stricte zod, anti-prototype-pollution) résistent en dynamique.
> Les points ci-dessous sont surtout des défauts de défense en profondeur, des écarts de
> contrat ou des risques résiduels documentés — aucun n'est de gravité CRITIQUE ou HAUTE.

---

## Tableau récapitulatif

| ID | Gravité | Titre |
|----|---------|-------|
| RT-01 | MOYENNE | Restauration : le schéma de la base restaurée n'est pas validé (triggers/vues arbitraires, chaîne d'audit reforgée) |
| RT-02 | MOYENNE | HTTP en clair sur le LAN tant que WP10 (TLS) n'est pas livré — **corrigé** |
| RT-03 | BASSE | `GET /exports/:report` écrit en base (audit) : écart au principe « aucun GET ne modifie l'état » |
| RT-04 | BASSE | `backup.externalDir` : écriture de fichiers par le process serveur hors du répertoire de données |
| RT-05 | BASSE | Anonymisation RGPD : collision possible sur l'identifiant `ancien-<id>` |

---

## RT-01 — Restauration d'une base non validée structurellement (MOYENNE)

**Fichier** : `server/src/modules/backup/restore.ts:208-270` (`verifyExtracted`), vérification de la
chaîne d'audit `restore.ts:244-251`.

**Constat** : à la restauration, la copie déchiffrée est contrôlée par `PRAGMA integrity_check`,
`PRAGMA foreign_key_check`, `application_id`, empreinte SHA-256 et sommes de contrôle des migrations
déjà appliquées (`schema_migrations`). **Le schéma lui-même (DDL des triggers, vues, tables) n'est
jamais comparé au schéma canonique** produit par les migrations. Par ailleurs la chaîne d'audit est
recalculée avec la **clé maîtresse contenue dans la sauvegarde** (`new Keystore(masterKey)`), donc
une sauvegarde forgée embarque une chaîne d'audit valide pour des données arbitraires.

**Scénario d'exploitation** : un administrateur applicatif malveillant (profil « utilisateur
authentifié malveillant » du modèle de menace §5.1) fabrique un `.gsbak` avec sa propre paire X25519
et son propre code de récupération, contenant une base dont le schéma a été modifié : par exemple un
`CREATE TRIGGER t AFTER INSERT ON movements BEGIN UPDATE stock_lines … END;` piégé, une vue masquant
une table, ou des lignes `schema_migrations` recopiant les `sha256` officiels mais associées à un
schéma réel différent. La restauration l'accepte (integrity_check structurel OK, sommes OK). Le
trigger persiste ensuite et s'exécute à chaque opération ; la chaîne d'audit, reforgée avec la clé de
la sauvegarde, passe `GET /audit/verify`. `trusted_schema=OFF` empêche l'appel de fonctions SQL
dangereuses mais pas l'exécution de triggers SQL ordinaires.

**Nuance** : action réservée aux administrateurs et partiellement inhérente à la fonction de reprise
après sinistre (la clé maîtresse voyage volontairement dans la sauvegarde, §5.12). Le modèle de
menace place l'administrateur **système** hors périmètre, mais l'administrateur **applicatif** ne
l'est pas : il ne devrait pas pouvoir contourner l'immuabilité de l'audit.

**Preuve** : revue de code. `verifyExtracted` ne lit jamais `sqlite_schema` pour le comparer à une
référence ; la confiance repose uniquement sur `integrity_check`/`foreign_key_check`/sommes de
migrations, tous satisfaits par une base forgée cohérente.

**Correctif recommandé** :
1. Après ouverture en lecture seule, extraire `SELECT type,name,sql FROM sqlite_schema WHERE name
   NOT LIKE 'sqlite_%'` et le comparer à une **empreinte canonique** du schéma attendu pour la
   version (hash des DDL normalisées produites par les migrations). Refuser en cas d'écart.
2. Alternative plus forte : restaurer **les données seules** dans un schéma fraîchement migré
   (import contrôlé table par table) plutôt que de remplacer le fichier de base entier.
3. Pour détecter les sauvegardes étrangères : signer l'en-tête `.gsbak` avec une sous-clé détenue
   par le serveur et exiger un mode « reprise après sinistre » explicite pour accepter une
   sauvegarde dont la clé maîtresse diffère.

---

## RT-02 — HTTP en clair sur le LAN avant WP10 (MOYENNE) — CORRIGÉ (voir « Corrections »)

**Fichier** : `server/src/main.ts:10-13` (TODO WP10 : HTTPS non livré) ; cookie de session
`server/src/http/session.ts:49-55` (`Secure` toujours positionné, mais service en HTTP).

**Constat** : le serveur ne parle qu'en HTTP clair (le TLS et la CA locale sont prévus en WP10). En
mode `--lan`, l'écran de connexion (`POST /auth/login`, identifiants en clair) et le cookie de
session transitent sur le réseau du cabinet sans chiffrement.

**Scénario d'exploitation** : un appareil du LAN (Wi-Fi invité, poste compromis — explicitement dans
le modèle de menace §5.1) capture le trafic et récupère les identifiants d'un utilisateur, ou tente
de rejouer la session. Le cookie `__Host-…; Secure` n'est en pratique pas stocké par un navigateur
sur une origine `http://` non-loopback, mais la requête de connexion en clair suffit à exposer le
mot de passe.

**Preuve** : dynamique — le serveur journalise `Server listening at http://127.0.0.1:8080` et répond
en HTTP ; `curl -D -` montre `Strict-Transport-Security` émis mais aucun TLS réel.

**Correctif recommandé** : livrer WP10 (HTTPS 8443 + CA locale à contraintes de nom) avant toute
exposition `--lan` ; d'ici là, maintenir l'avertissement et, idéalement, **refuser `--lan` sans
`--allow-insecure` explicite**. Le `README` et la bannière documentent déjà le risque : le point est
conservé car il tombe dans le périmètre de la mission (serveur/API) et le modèle de menace.

---

## RT-03 — `GET /exports/:report` modifie l'état (BASSE)

**Fichier** : `server/src/modules/exports/routes.ts:19-50` (`deps.audit.record` dans un `withTx`) ;
contrat `shared/src/contracts/routes.ts:484-493` (`method: 'GET'`).

**Constat** : le §5.4 affirme « Aucune route GET ne modifie l'état », or l'export effectue une
**écriture** (ligne `EXPORT_DONE` dans `audit_log`) dans une transaction, sur une méthode GET non
soumise au jeton CSRF.

**Scénario** : non exploitable en cross-site — le cookie de session est `SameSite=Strict`, donc une
requête GET déclenchée par un site tiers (`<img>`, `fetch`) n'emporte pas le cookie et reçoit 401.
L'impact se limite à un écart de contrat et à la possibilité, pour un utilisateur authentifié, de
générer des écritures d'audit par de simples GET (limité par `rateLimit: 'export'`, 10/min).

**Preuve** : dynamique — `GET /api/v1/exports/stock?format=csv` crée une entrée `EXPORT_DONE`
visible dans `/audit` ; sans cookie, la même requête renvoie 401 (SameSite protège).

**Correctif recommandé** : soit documenter explicitement l'exception (audit « lecture tracée »),
soit basculer l'export en `POST` pour respecter le principe et bénéficier du contrôle CSRF.

---

## RT-04 — Écriture hors répertoire de données via `backup.externalDir` (BASSE)

**Fichier** : `server/src/modules/backup/files.ts:133-160` (`validateExternalDir`),
`server/src/modules/backup/service.ts:138-169`.

**Constat** : un administrateur peut configurer n'importe quel chemin absolu, existant et inscriptible
par le compte de service, hors du répertoire de données, comme destination de copie externe. Le
process serveur y écrit alors des fichiers `gs-*.gsbak` (sauvegardes chiffrées) et y applique une
rotation.

**Scénario** : capacité d'écriture arbitraire limitée — noms générés par le serveur, motif
`gs-*.gsbak` uniquement, rotation ne supprimant que ce motif, sonde d'inscriptibilité. Un admin peut
néanmoins faire écrire le process dans des emplacements non prévus (remplissage disque ailleurs,
dépôt de fichiers dans un partage). Reste une action d'administrateur à portée réduite (défense en
profondeur).

**Preuve** : revue de code — `validateExternalDir` n'impose qu'« absolu + existant + hors data dir +
inscriptible », sans liste blanche ni confinement supplémentaire.

**Correctif recommandé** : restreindre à une liste blanche de racines (volumes amovibles détectés,
`%USERPROFILE%`, points de montage connus) ou journaliser/alerter sur tout dossier hors d'un
ensemble attendu ; conserver la vérification d'inscriptibilité et la rotation ciblée déjà en place.

---

## RT-05 — Collision possible à l'anonymisation RGPD (BASSE)

**Fichier** : `server/src/modules/users/service.ts:176-182`.

**Constat** : l'anonymisation remplace l'identifiant par `ancien-<id>`. La colonne `users.username`
est `UNIQUE COLLATE NOCASE` : si un compte nommé exactement `ancien-<id>` existe déjà, l'`UPDATE`
échoue et l'anonymisation est refusée.

**Scénario** : un utilisateur crée volontairement un compte `ancien-7` pour bloquer l'anonymisation
du compte d'identifiant 7 (déni de conformité ponctuel, pas de fuite de données). Probabilité faible,
impact faible.

**Correctif recommandé** : utiliser un préfixe réservé non saisissable (ex. caractère interdit dans
les identifiants utilisateurs : `#ancien-<id>`) ou gérer la collision (suffixe aléatoire) pour
garantir que l'anonymisation aboutit toujours.

---

## Ce qui a résisté (contrôles vérifiés)

**Authentification / sessions**
- Anti-énumération : identifiant inconnu, compte inactif, verrouillé ou mauvais mot de passe →
  même 401 `INVALID_CREDENTIALS`, exactement une dérivation scrypt (hachage factice). Vérifié.
- Anti-force brute : verrouillage progressif par compte + limite IP 10/min sur `/auth/login` et
  `/setup` → 429 après 10 essais (vérifié en dynamique).
- scrypt N=2^17, comparaison à temps constant, sémaphore anti-DoS mémoire (2 simultanés, file ≤ 20,
  sinon 503) bien implémenté (hand-off correct du sémaphore).
- Sessions serveur, jeton 256 bits, seul le SHA-256 stocké ; régénération anti-fixation à la
  connexion et au changement de mot de passe ; révocation globale sur rôle/désactivation/reset.
- Cookie de session illisible/altéré → traité comme anonyme (401), cookie périmé effacé.

**CSRF / origine / réseau**
- `Origin`/`Referer` exigé et comparé à l'origine servie sur toute méthode non sûre (login et setup
  compris) ; absence ou valeur croisée → `ORIGIN_INVALID`. Vérifié.
- Jeton CSRF synchronisé par session exigé sur les routes authentifiées non sûres ; jeton erroné →
  `CSRF_INVALID`. Vérifié.
- Garde d'hôte : `Host` hors certificat → 421 (anti DNS-rebinding). Vérifié.
- Garde d'IP : sources non privées refusées (403) ; `trustProxy:false` → `X-Forwarded-For` ignoré,
  pas d'usurpation de source (vérifié : XFF `8.8.8.8` sans effet).
- Jeton d'installation exigé hors boucle locale, fondé sur l'IP réelle du socket (non usurpable).

**Contrôle d'accès**
- Refus par défaut (`register-route`/`onRoute` : toute route hors registre fait échouer le démarrage).
- Rôle vérifié avant `must_change_password` ; utilisateur simple → `FORBIDDEN` sur routes admin
  (users, audit, purge, export audit). Pas d'élévation user→admin via `PATCH /users/:id`. Vérifié.
- Règles objet (dernier admin non rétrogradable, pas d'auto-anonymisation, annulation auteur<24h/admin).

**Injection / validation / sortie**
- zod `.strict()` : clés inconnues rejetées (`evilExtra` → VALIDATION_ERROR). Vérifié.
- Anti-prototype-pollution : `onProtoPoisoning/onConstructorPoisoning: 'error'`, caractères de
  contrôle dans le JSON rejetés (`INVALID_JSON`). Vérifié.
- SQL exclusivement en requêtes préparées paramétrées (règle ESLint `no-sql-concat`).
- Injection de formules CSV neutralisée : cellule `=2+5+cmd|calc` exportée en `'=2+5+cmd|calc`
  (vérifié sur un export réel) ; bruit de tête (espaces/contrôles) également couvert ; xlsx en
  `inlineStr`, pas d'élément `<f>`.
- Import CSV : détection d'encodage, RFC 4180, bornes strictes (2 Mio / 5000 lignes / 30 colonnes /
  500 car.), jeton dry-run→commit lié au fichier (SHA-256) + utilisateur + TTL, usage unique.
- Regex GS1 / normalisation / sanitation : linéaires, pas de ReDoS constaté.

**Stock / concurrence / idempotence**
- 150 sorties concurrentes de 1 sur un stock de 100 → 100 × 201, 50 × 409, stock final = 0, jamais
  négatif (connexion d'écriture unique + `BEGIN IMMEDIATE` + triggers `movements_check_source`).
- Idempotence `operationId` : rejeu par un autre utilisateur ou autre type → 409, pas de détournement.

**Sauvegarde / crypto**
- `.gsbak` : AES-256-GCM par blocs, nonce compteur + drapeau final, AAD = SHA-256 de l'en-tête →
  réordonnancement/troncature/altération détectés ; aucune compression (pas de « bombe »).
- Restauration : flux borné vers disque (413 au-delà du plafond), noms d'entrée en liste blanche
  (pas de traversée de chemin via le contenu), `stagingId` validé, nettoyage des zones de transit,
  5 tentatives max de code de récupération, une seule restauration à la fois.
- Keystore : master.key 0600 (POSIX), sous-clés HKDF par usage, secret SMTP AES-256-GCM jamais
  renvoyé ni journalisé.

**Journalisation / audit / fuite**
- Chaîne d'audit HMAC vérifiée (123 entrées, `ok:true`) ; triggers anti-UPDATE/DELETE ; masquage des
  clés sensibles (`SENSITIVE_KEY`) et `redact` pino (`cookie`, `x-csrf-token`, `*.password`,
  `*.recoveryCode`, `*.setupToken`…). Aucun secret observé dans `/audit`.
- Messages d'erreur sans fuite ; erreurs SMTP assainies (secrets masqués, CR/LF retirés).

**En-têtes / divers**
- CSP stricte (`default-src 'none'`, Trusted Types), `nosniff`, `Referrer-Policy: no-referrer`,
  `Permissions-Policy`, COOP/CORP same-origin, `Cache-Control: no-store`, pas d'en-tête `Server`.
- Corps JSON > 64 Kio → 413 ; `ignoreTrailingSlash:false`, `caseSensitive:true`.

**Chaîne d'approvisionnement / CI**
- `npm audit` (prod et complet) : **0 vulnérabilité**.
- `.npmrc` : `ignore-scripts=true`, `save-exact=true`, `engine-strict=true`.
- CI : actions épinglées par empreinte de commit, `permissions: contents: read`,
  `persist-credentials: false`, `npm ci --ignore-scripts`, audit bloquant, `npm audit signatures`.

---

## Portée et limites du test
- Attaques dynamiques menées uniquement sur `127.0.0.1:8080`, base jetable (`mktemp -d`), serveur
  arrêté proprement en fin de mission. Aucune cible externe.
- TOTP/MFA et l'accès distant (§10) ne sont pas encore implémentés : hors périmètre de ce test
  (à réévaluer à leur livraison).
- Le front n'étant pas livré, les vecteurs côté client (XSS DOM, service worker, IndexedDB) n'ont
  pas été testés dynamiquement ; la CSP et l'absence de script en ligne ont été vérifiées côté
  serveur.

---

## Corrections

Chaque correctif est accompagné d'un test de régression qui échoue sur le code antérieur et passe
après correction. RT-02 (TLS) a été traité par le lot WP10.

| ID | Commit | Correctif | Test(s) de régression |
|----|--------|-----------|-----------------------|
| RT-01 | `5b66947` | Restauration refusée si `schema_migrations` ≠ versions `1..v` aux sommes connues (`SCHEMA_MIGRATIONS`) ou si `sqlite_schema` normalisé diffère du schéma canonique obtenu en appliquant les migrations sur une base vierge en mémoire (`SCHEMA_MISMATCH` : table, vue, index ou trigger ajouté, retiré ou modifié). Rupture d'audit déclarée → `AUDIT_VERIFIED {ok:false, context:'restore'}` dans la nouvelle base. `BACKUP_RESTORED` consigne l'empreinte du `.gsbak`, de la base et du schéma, l'auteur et la tête de chaîne remplacée. Clé maîtresse transportée : évaluée dans l'[ADR 0071](../adr/0071-restauration-schema-cle-maitresse.md) (risque résiduel accepté, documenté). | `server/test/backup/backup.test.ts` : « RT-01 : refuse une base au schéma non canonique (…) » (7 cas), « RT-01 : rupture d'audit déclarée… », « RT-01 : la restauration consigne empreinte… » ; `server/test/db/schema-fingerprint.test.ts` |
| RT-02 | `0a1f934`, `7cc41e9` | HTTPS 8443 avec CA locale à contraintes de nom (NameConstraints critique, clé chiffrée 0600) et certificat serveur renouvelé à chaud ; HTTP 8080 ne sert l'application qu'à une source ET un `Host` de boucle locale, sinon uniquement `/ca.crt`, la page d'installation du certificat et une redirection 308 vers HTTPS (autres méthodes : 405) ; gardes d'IP/hôte avant tout (pas de redirection ouverte) ; garde d'hôte alignée sur les noms du certificat. Voir [ADR 0002](../adr/0002-tls-ca-locale.md). | `server/test/tls/https-server.test.ts` (HTTPS valide avec la CA, refus sans CA, HSTS, aucune API en clair hors localhost, 405 en POST, 421 hôte inconnu, renouvellement sur changement d'IP + audit), `server/test/tls/name-constraints.test.ts` (OpenSSL refuse un site Internet / IP publique signé par la CA), `server/test/tls/ca.test.ts` |
| RT-03 | `301d607` | Exception documentée (§5.4) plutôt que bascule en POST : marqueur de contrat `tracedRead: true` (export, téléchargement de sauvegarde, vérification d'audit, contrôle d'intégrité), refusé hors GET au démarrage ; toute autre route GET qui écrit en base fait échouer la CI. Front inchangé. | `server/test/security/get-routes-state.test.ts` |
| RT-04 | `28dea54` | `externalDir` : chemin absolu normalisé, existant, dossier, sans lien symbolique (`realpath` identique), hors dossiers système POSIX/Windows, ni dans ni au-dessus du répertoire de données, inscriptible ; revérifié à chaque copie/liste/téléchargement ; noms `gs-*.gsbak` uniquement ; refus audités (`BACKUP_FAILED`, `stage: settings` / `external`). | `server/test/backup/backup.test.ts` : describe « RT-04 : dossier de copie externe restreint et audité » |
| RT-05 | `982cde0` | Identifiant d'anonymisation `#ancien-<id>` : `#` interdit dans les identifiants saisis, aucune préemption possible ; unicité garantie par l'`id`. | `server/test/auth/users.test.ts` : « RT-05 : anonymisation sans collision possible… » |
