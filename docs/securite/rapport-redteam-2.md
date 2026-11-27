# Rapport de test d'intrusion n°2 (red team interne)

- **Cible** : `gestion-logiciel`, branche `claude/conception-v1` (lots WP8..WP12 : front React, mode
  hors ligne / service worker / IndexedDB, CSP & Trusted Types, service de fichiers statiques, TLS /
  CA locale, build SEA & installateurs, CI de publication, exports PDF/xlsx).
- **Périmètre** : tout ce qui est nouveau depuis le rapport n°1 + vérification que RT-01..05 restent
  corrigés (tentatives de contournement des correctifs).
- **Référentiels** : OWASP ASVS 4.0.3 L2, OWASP Top 10, OWASP Top 10 client-side.
- **Méthode** : revue de code offensive (`web/src`, `server/src/http`, `server/src/tls`,
  `server/src/export`, `packaging/`, `.github/workflows`) + attaques dynamiques locales
  (`npm run build`, serveur sur dossier `mktemp` jetable, HTTP 8092 / HTTPS 8493, `curl`, `openssl`,
  Playwright/chromium). Aucune cible externe ; serveur arrêté en fin de mission.
- **Date** : 2026-11-27.

> **Synthèse** : le front et le socle hors ligne sont solides. Aucune vulnérabilité CRITIQUE ou
> HAUTE. React échappe toute sortie (aucun `dangerouslySetInnerHTML`, aucun `innerHTML`), la CSP +
> Trusted Types sont strictes et effectives, le service de fichiers statiques est une table en
> mémoire (pas d'accès disque → traversée de chemin impossible), le service worker n'intercepte
> jamais `/api/`, le TLS à contraintes de nom résiste. Les points ci-dessous sont un défaut de
> confidentialité résiduel du mode hors ligne (MOYEN) et des écarts de défense en profondeur (BAS).
> `npm audit` (prod et complet) : **0 vulnérabilité**. RT-01..05 restent corrigés.

---

## Tableau récapitulatif

| ID | Gravité | Titre |
|----|---------|-------|
| RT2-01 | MOYENNE | Hors ligne : l'instantané en cache est lisible SANS authentification quand le serveur est injoignable (lecture du stock d'un autre utilisateur / sans compte) |
| RT2-02 | BASSE | CI de publication : `actions/upload-artifact` et `download-artifact` non épinglées par empreinte (tag `@v4` mutable) alors que tout le reste l'est |
| RT2-03 | BASSE | Clé privée du certificat serveur (`server.key`) stockée en clair, alors que la clé de la CA est chiffrée |
| RT2-04 | BASSE | HSTS sans `includeSubDomains` (défense en profondeur) |
| RT2-05 | BASSE | macOS : jeton d'installation écrit dans `/var/log/gestion-stock.log` lisible par le groupe `wheel` |

---

## RT2-01 — Lecture du cache hors ligne sans authentification (MOYENNE)

**Fichiers** :
- `web/src/session/session-context.tsx:83-92` (`startOffline` → `readAny()`),
- `web/src/offline/sync.ts:41-50` (`OfflineCache.readAny` : ignore le propriétaire),
- `web/src/offline/sync.ts:167-210` (`offlineIdentity` : reconstruit une session « authentifiée »),
- `web/src/offline/OfflineProvider.tsx:118-128` (effacement du cache UNIQUEMENT à `logout`/`revoked`,
  pas à l'expiration par inactivité), `OfflineProvider.tsx:158-160` (`cache.readAny()` si anonyme).

**Constat** : à l'ouverture, si le premier appel d'API échoue en `NETWORK_ERROR` (serveur injoignable),
`SessionProvider` appelle `startOffline()`, qui lit `OfflineCache.readAny()`. `readAny()` renvoie le
**dernier instantané valide du poste quel que soit l'utilisateur qui l'a mis en cache** (seule la
péremption à 7 jours est vérifiée, pas le propriétaire). `offlineIdentity()` fabrique alors une
session `status:'authenticated'` (rôle `user`, `displayName` de l'ancien propriétaire) **sans aucune
saisie d'identifiant**. L'instantané (`shared/src/schemas/offline.ts`) contient le stock complet du
cabinet : produits, **marqueur `narcotic`**, quantités, **emplacements et lots**. Par ailleurs le
cache n'est effacé qu'à la déconnexion explicite ou à la révocation — **pas** à l'expiration par
inactivité (choix §5.13) : après qu'une session a expiré toute seule, l'instantané reste relisible.

**Scénario d'exploitation** : poste partagé du cabinet. L'utilisateur A ouvre une session (instantané
mis en cache). Sa session expire par inactivité (cache conservé). Un tiers (autre employé, ou
personne sans compte) coupe le réseau / le serveur est éteint, puis ouvre le navigateur : l'app
démarre en session « hors ligne » et affiche en lecture seule tout le stock, y compris **où sont
rangés les stupéfiants et en quelle quantité** — information de valeur pour un cambriolage ciblé.
Aucune authentification n'est demandée.

**Preuve** :
- `offlineSnapshot` exige l'authentification en direct : `GET /api/v1/offline/snapshot` → 401 (vérifié
  dynamiquement). La lecture sans authentification ne concerne QUE la copie déjà en cache local.
- Chemin de code : `readAny()` ne compare pas `meta.userId` ; `boot()` (`session-context.tsx:113-116`)
  passe en session authentifiée sur `offlineMe` non nul.

**Limites (ce qui borne la gravité)** : lecture seule stricte (garde d'écriture + `csrfToken` vide +
rejet serveur) ; rôle forcé à `user` (aucun écran d'administration, l'instantané ne contient ni
utilisateur, ni note, ni audit, ni secret) ; session factice démontée dès que le serveur répond
(`OfflineProvider.tsx:97-99` → `retry()` → `me` → 401 → anonyme) ; nécessite un accès local au poste
**et** un serveur injoignable. Risque réel mais de portée réduite, en partie documenté (§5.13, §7.1).

**Correctif recommandé** :
1. Lier la reprise hors ligne à une preuve de l'utilisateur : n'autoriser `readAny()`/`offlineIdentity`
   qu'après une ré-authentification locale minimale (ex. le dernier `username` + mot de passe vérifié
   hors ligne contre un vérificateur scrypt mis en cache), au lieu d'ouvrir la session sur le simple
   fait qu'un instantané existe.
2. Effacer (ou chiffrer au repos avec une clé dérivée du mot de passe) l'instantané à l'expiration par
   inactivité aussi, pas seulement à la déconnexion.
3. À défaut, restreindre `readAny()` au `userId` du dernier utilisateur connu de ce poste et afficher
   un bandeau « données en cache de &lt;nom&gt; — lecture seule, non authentifiée ».

---

## RT2-02 — Actions de CI non épinglées dans le workflow de publication (BASSE)

**Fichier** : `.github/workflows/release.yml:96` (`actions/upload-artifact@v4`) et `:124`
(`actions/download-artifact@v4`).

**Constat** : toutes les autres actions du dépôt sont épinglées par empreinte de commit (ex.
`actions/checkout@d23441a…`), conformément au rapport n°1. Ces deux-là utilisent le tag mutable `@v4`.
`download-artifact` s'exécute dans le job `release` qui dispose de `permissions: contents: write`
(création de release). Un détournement du tag `v4` (compromission du mainteneur de l'action, force-push
de tag) permettrait d'exécuter du code dans un job doté d'un droit d'écriture sur le dépôt. Le commentaire
du fichier reconnaît déjà le point (« Version à épingler par empreinte de commit »).

**Preuve** : `grep -n "uses:" .github/workflows/release.yml | grep -v '@[0-9a-f]\{40\}'` → les deux lignes.

**Correctif recommandé** : épingler par SHA de commit (comme `checkout`/`setup-node`), laisser
Dependabot proposer les mises à jour.

---

## RT2-03 — Clé privée du certificat serveur en clair sur disque (BASSE)

**Fichier** : `server/src/tls/server-cert.ts:87,139` (`toPem('PRIVATE KEY', …)` puis
`writePrivateFile(keyFile, keyPem)`), à comparer à `server/src/tls/ca.ts:213-217` (clé de CA
**chiffrée** AES-256-GCM dans `ca.key.enc`).

**Constat** : `tls/server.key` est écrit en PKCS#8 **non chiffré** (droits 0600), alors que la clé de
la CA, elle, est scellée par la sous-clé HKDF `tls-ca`. Protection asymétrique : une copie du seul
dossier `tls/` (sauvegarde partielle, mauvaise exfiltration, instantané de volume) exposerait la clé
TLS serveur active, sans la clé maîtresse. La clé ne vaut que pour les noms locaux (contraintes de la
CA), ce qui limite l'impact à l'usurpation du serveur sur le LAN.

**Preuve** : dynamique — `head -1 <data>/tls/server.key` → `-----BEGIN PRIVATE KEY-----` (clair) ;
`ls -la` → `ca.key.enc` d'un côté, `server.key` de l'autre.

**Correctif recommandé** : sceller `server.key` comme `ca.key.enc` (sous-clé HKDF dédiée), ou
documenter explicitement le choix (la clé maîtresse étant de toute façon dans le même dossier de
données, le gain est surtout contre une fuite partielle du dossier `tls/`).

---

## RT2-04 — HSTS sans `includeSubDomains` (BASSE)

**Fichier** : `server/src/http/security-headers.ts:27` (`'strict-transport-security': 'max-age=31536000'`).

**Constat** : l'en-tête HSTS n'a ni `includeSubDomains` ni `preload`. Pour une application servie par
IP/nom d'hôte local, l'omission est défendable (éviter d'imposer HTTPS à d'éventuels sous-domaines du
nom de machine), mais c'est un écart au durcissement recommandé. Impact faible en déploiement LAN.

**Correctif recommandé** : ajouter `; includeSubDomains` si aucun sous-domaine en clair n'est
attendu ; sinon documenter l'omission volontaire.

---

## RT2-05 — Jeton d'installation écrit dans un journal lisible par `wheel` (macOS) (BASSE)

**Fichier** : `packaging/macos/scripts/postinstall:33-34` (log `640`, `chown "${SERVICE_USER}:wheel"`),
`:62` (`echo "Jeton d'installation : ${token}" >> "${LOG}"`).

**Constat** : le postinstall écrit le jeton d'installation dans `/var/log/gestion-stock.log`, fichier
en `640` appartenant au groupe `wheel` : tout compte du groupe `wheel` (administrateurs) peut le lire.
Le jeton n'est utile qu'avant la création du premier compte et à usage unique, et n'est exigé que
hors boucle locale ; l'exposition reste donc étroite, mais écrire un secret d'amorçage dans un journal
est une mauvaise pratique.

**Correctif recommandé** : ne pas journaliser le jeton (le dialogue `osascript` suffit), ou le purger
du journal dès qu'un compte existe.

---

## Ce qui a résisté (contrôles vérifiés)

**Front React / XSS / sorties**
- Aucun `dangerouslySetInnerHTML`, `innerHTML`, `document.write`, `eval` ni `new Function` dans
  `web/src` (vérifié par recherche). Les noms de produits/lots/emplacements/notes et les codes-barres
  scannés sont rendus comme texte par React (échappement automatique).
- Téléchargements (`saveBlob`, `helpers.ts:41-50`) : URL `blob:`, attribut `download`, nom de fichier
  assaini côté client (`filenameFromDisposition`, caractères sûrs uniquement). Pas d'`href`/`src`
  pilotés par une URL utilisateur, pas de `target="_blank"`.
- Exports : PDF (`export/pdf.ts`) texte seul, sans lien/JS/pièce jointe, cellules via `cleanText` ;
  xlsx (`export/xlsx.ts`) en `inlineStr` uniquement, jamais d'élément `<f>`, `sanitizeCell` (anti
  injection de formule, variantes pleine chasse + bruit de tête) + `escapeXml` + nom de feuille purgé.

**Redirection après connexion**
- `safeReturnPath` (`app/guards.tsx:10-15`) : n'accepte qu'un chemin interne (`/…`), rejette `//`,
  `/\`, `connexion`/`installation`. Pas d'open redirect (la navigation est cliente, même origine).

**CSP / Trusted Types**
- En-tête vérifié en direct : `default-src 'none'`, `script-src 'self' 'wasm-unsafe-eval'`,
  `require-trusted-types-for 'script'`, `trusted-types gs-sw`, `base-uri 'none'`,
  `frame-ancestors 'none'`. `index.html` sans script ni style en ligne (aucun nonce requis).
- Politique `gs-sw` (`offline/register-sw.ts`) : `createScriptURL` n'autorise QUE `/sw.js` ; la
  liste `trusted-types` sans `allow-duplicates` empêche le squat du nom de politique.

**Service worker / cache / IndexedDB**
- `classifyRequest` : `/api/*` et `/sw.js` toujours en `bypass` — aucune réponse d'API mise en cache
  ni interceptée (pas de fuite de session/stock via le SW). Navigation : réseau d'abord, coquille en
  repli. Mise en cache limitée aux `/assets/*` fingerprintés (`res.ok`) : pas d'empoisonnement par un
  chemin arbitraire ; purge des anciens caches à l'`activate`.
- `OfflineCache.write` efface le cache si l'utilisateur ou l'`instanceId` change ; effacement à la
  déconnexion et à la révocation. Écriture hors ligne impossible (garde + `csrfToken` vide + rejet
  serveur) : pas de rejeu d'écritures au retour en ligne.

**Service de fichiers statiques**
- Table **en mémoire** (aucun accès disque au moment de la requête) : la traversée de chemin ne peut
  pas lire de fichier hors du bundle. Vérifié dynamiquement : `/%2e%2e/%2e%2e/etc/passwd`,
  `/..%2f..%2fserver/package.json`, octet nul (`%00`), antislash (`%5c`) → 404 ou coquille SPA
  (`index.html`), jamais un fichier du serveur. `normalizePath` rejette `\` et `\0` ; ETag = SHA-256,
  304 sur `If-None-Match` (vérifié) ; `assets/*` immuables, reste en `no-cache`.

**TLS / CA locale** (vérifié `openssl` + `curl --cacert`)
- CA ECDSA P-256, `NameConstraints` **critique** (DNS `vm`/`local`/`localhost`, CIDR privés
  uniquement) : impossible de signer un site Internet. Clé de CA chiffrée, dossier `tls/` 0700,
  fichiers 0600. HTTPS valide avec la CA, HSTS présent. Garde d'hôte : `Host: evil.com` → 421
  (anti rebinding) ; POST HTTP depuis la boucle locale → 403 (Origin) ; `/ca.crt` et
  `/certificat.html` servis en clair, le reste redirigé ; pas d'open redirect dans la redirection
  (hôte limité aux noms du certificat).

**Packaging / service / CI**
- systemd : `User=gestion-stock`, `ProtectSystem=strict`, `ReadWritePaths` limité, `NoNewPrivileges`,
  `CapabilityBoundingSet=` vide, `RestrictAddressFamilies`, `UMask=0077`. macOS : `_gestionstock`
  (shell `/usr/bin/false`), `DATA_DIR` 0700. Windows : compte virtuel `NT SERVICE\GestionStock`,
  pare-feu profil **Privé** seulement. Docker : distroless `nonroot` (65532). `--lan` par défaut mais
  restreint aux réseaux privés (sauf `--allow-public`).
- Release : `WINSW` téléchargé **puis vérifié par SHA-256** (échec si absent/faux) ; pas d'injection
  via `${{ github.event.* }}` (seules des valeurs maîtrisées — version du `package.json`, `GITHUB_REF_NAME`
  cité — entrent dans les `run`) ; `permissions` minimales par job ; `persist-credentials: false`.
- `npm audit --omit=dev` et complet : **0 vulnérabilité**. `.npmrc` : `ignore-scripts`, `save-exact`.

---

## Statut de vérification des correctifs du rapport n°1

| ID | Statut | Vérification |
|----|--------|--------------|
| RT-01 | **Corrigé (confirmé)** | `restore.ts:218-221` refuse une base dont `schema_migrations` n'est pas contiguë (`SCHEMA_MIGRATIONS`) ou dont le schéma diffère du schéma canonique (`SCHEMA_MISMATCH`, `diffSchema`/`isSameSchema`) ; empreinte de schéma consignée (`:300,336`). Les triggers/vues/index forgés sont rejetés. Résiduel « clé maîtresse transportée » assumé (ADR 0071). Tentative de contournement par base forgée cohérente : bloquée par la comparaison au schéma canonique. |
| RT-02 | **Corrigé (confirmé dynamiquement)** | HTTPS 8443 opérationnel avec CA à contraintes de nom (`openssl` : `NameConstraints critical`), HSTS présent, HTTP hors boucle locale limité à `/ca.crt` + page CA + redirection 308, `Host` inconnu → 421, POST HTTP → 405/403. Aucune API en clair hors localhost. |
| RT-03 | **Corrigé (confirmé)** | Marqueur de contrat `tracedRead: true` présent (`http/register-route.ts`, `shared/contracts/routes.ts:60-68`) ; exception documentée, refusée hors GET. |
| RT-04 | **Corrigé (confirmé)** | `validateExternalDir` (`backup/files.ts:238-291`) : `realpathSync.native` (anti lien symbolique), hors dossiers système, ni dans ni au-dessus du dossier de données, revérifié à chaque opération, noms `gs-*.gsbak`. |
| RT-05 | **Corrigé (confirmé)** | Identifiant d'anonymisation `#ancien-<id>` (`users/service.ts:222-227`), `#` interdit à la saisie : plus de préemption possible. |

---

## Portée et limites

- Attaques dynamiques menées uniquement sur `127.0.0.1` (HTTP 8092, HTTPS 8493), base jetable
  (`mktemp -d`), serveur arrêté proprement. Aucune cible externe.
- Scripts : `/tmp/claude-0/-home-user-gestion-logiciel/27b10f12-11e2-526b-be24-3b4bd8b5217a/scratchpad/redteam2/`.
- Le scénario RT2-01 a été établi par revue de code et confirmation que `offlineSnapshot` exige
  l'authentification en direct (401) tandis que la copie en cache est relisible sans elle ; la mise en
  scène Playwright complète (installation + péremption + coupure serveur) n'a pas été automatisée
  jusqu'au bout, le chemin de code étant sans ambiguïté.

---

## Corrections

Chaque correctif est accompagné d'un test de régression qui échoue sur le code antérieur.

| ID | Commit | Correctif | Test(s) de régression |
|----|--------|-----------|-----------------------|
| RT2-01 | `025e599` | Décision client : consultation hors ligne **avec ressaisie du mot de passe** ET cache **chiffré au repos**. IndexedDB `gs-offline` v2 (store `vault`, stores en clair v1 supprimés à la mise à niveau) : en clair seulement `{userId, username, salt, iterations, iv, etag, date}` ; instantané et nom affiché dans `ciphertext` AES-GCM 256, clé **non extractible** dérivée par PBKDF2-SHA256 (600 000 itérations, sel 16 o par utilisateur et par poste), AAD liant les métadonnées en clair (une date prolongée rend le cache indéchiffrable). WebCrypto seul, aucune dépendance. Clé dérivée à la connexion (écran de connexion), en mémoire uniquement ; ni clé ni mot de passe stockés. Session restaurée après rechargement (pas de mot de passe) : cache chiffré conservé mais **non mis à jour** jusqu'à la prochaine connexion/déverrouillage (solution retenue : la plus simple, sans clé persistée). Serveur injoignable : écran « Déverrouiller la consultation hors ligne » (identifiant pré-rempli), mot de passe vérifié par la réussite du déchiffrement, délai croissant après 3 échecs (5 s → 5 min), effacement après 10 échecs ; `readAny` supprimé. Effacement à la déconnexion, au changement d'utilisateur, à la révocation, à la désactivation, après 7 jours ; expiration par inactivité : clé oubliée, cache chiffré conservé ; changement de mot de passe : ré-chiffrement (nouveau sel). Résiduel : attaque par dictionnaire sur une copie du cache, ralentie par PBKDF2 (§5.13). | `web/src/offline/vault.test.ts` (primitives, aucune donnée en clair, sans clé ni lecture ni écriture, expiration, 7 jours, AAD, changement d'utilisateur / de mot de passe, onglet à clé obsolète, déverrouillage, limitation) ; `web/src/offline/offline.test.tsx` « RT2-01 : exige le mot de passe… » ; E2E `e2e/tests/offline.spec.ts` (coupure → écran de déverrouillage → mauvais mot de passe refusé → bon mot de passe → données ; aucun nom de produit en clair dans IndexedDB) |
| RT2-02 | `ce06edd` | `actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02` (v4.6.2) et `actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093` (v4.3.0), SHA obtenus par `git ls-remote` (tags `v4` légers ; `gh api` non autorisé dans cet environnement). Dependabot (`github-actions`) propose les mises à jour. | `server/test/packaging/actions-pinned.test.ts` (toute référence `uses:` d'un workflow doit être un SHA de 40 caractères) |
| RT2-03 | `e838794` | `tls/server.key.enc` : PKCS#8 scellé AES-256-GCM par la sous-clé HKDF dédiée `tls-server` (même format que `ca.key.enc`), 0600, déchiffré en mémoire au démarrage ; correspondance clé/certificat vérifiée ; ancien `server.key` en clair scellé puis supprimé ; clé indéchiffrable (autre clé maîtresse) → nouveau certificat. ADR 0002 mise à jour. | `server/test/tls/ca.test.ts` : « RT2-03 : clé privée chiffrée au repos… », « RT2-03 : un ancien server.key en clair est scellé puis supprimé » |
| RT2-04 | `63bfd65` | **Non ajouté, omission documentée** (`security-headers.ts`) : le logiciel est servi sur IP (HSTS ignoré par les navigateurs, RFC 6797 §8.1.1), sur le nom du PC, `<pc>.local` et `localhost`, sans sous-domaines légitimes : `includeSubDomains` n'apporte rien, et sur `localhost` imposerait HTTPS à tout service `*.localhost` du poste ; `preload` impossible (pas de domaine public). Le cookie `__Host-gs_sid` exclut déjà l'injection de cookie par un sous-domaine. | `server/test/security/http-guards.test.ts` (valeur exacte `max-age=31536000`) |
| RT2-05 | `d0b6bb8` | Postinstall macOS : le jeton n'est plus écrit dans le journal ; `/var/log/gestion-stock.log` en **0600, propriété du compte de service** (`_gestionstock`, plus le groupe `wheel`) — ce journal reçoit aussi la ligne de démarrage du serveur ; purge des jetons écrits par une version antérieure ; affichage par le dialogue de session, relecture par `sudo -u _gestionstock /usr/local/gestion-stock/gestion-stock print-setup-token` (documentée dans le script et le guide). | `server/test/packaging/macos-postinstall.test.ts` |
