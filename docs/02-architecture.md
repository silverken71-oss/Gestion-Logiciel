# Document d'architecture — Gestion des stocks d'un cabinet médical

Statut : contrat de développement v1.0 (27/11/2026). Référence fonctionnelle : `docs/01-besoins.md` (identifiants EF-xx / ENF-xx).
Toute dérogation à ce document passe par un ADR (`docs/adr/NNNN-titre.md`).

## 0. Décisions clés (résumé)

| Sujet | Décision | Justification courte |
|---|---|---|
| Licence | **AGPL-3.0-or-later** (décision client 8.4-5) | Copyleft, y compris si quelqu'un héberge le logiciel « en service » pour plusieurs cabinets. |
| Runtime | **Node.js 24 LTS** (support jusqu'en 04/2028) ; Node 22 refusé | Node 22 passe en fin de vie en 04/2027 ; 24 fournit `node:sqlite`, SEA avec assets, `crypto.scrypt`, X25519. |
| Langage | TypeScript 6.0 strict (7 bloqué : typescript-eslint exige <6.1), ESM | Typage partagé front/back via `shared/`. |
| Serveur HTTP | **Fastify 5** | Validation/hook par route, `inject()` pour les tests, maintenu, performant, journalisation pino intégrée. |
| Base | **SQLite via `node:sqlite`** (intégré), mode WAL, migrations SQL versionnées | Zéro dépendance native → exécutable unique possible ; accès isolé derrière `db/connection.ts` (bascule vers `better-sqlite3` possible sans toucher aux modules). |
| Hachage | **scrypt natif** (`node:crypto`), N=2^17, r=8, p=1 | Recommandé par OWASP (Password Storage CS) et accepté ASVS L2 ; évite le module natif argon2. Dérogation assumée à ENF-01 (« Argon2id ou bcrypt ») : à valider par ADR-0003. |
| Front | **React 19 + Vite 6 + react-router 8**, CSS natif (variables + CSS modules) | Écosystème connu des développeurs, tests faciles ; pas de framework CSS ni de bibliothèque d'état (fetch typé maison). Preact écarté (gain faible, compatibilité). |
| Validation | **zod 4** dans `shared/` (même schéma client/serveur) | Une seule source de vérité des contrats. |
| Scan webcam | **zxing-wasm** (WASM auto-hébergé, chargé à la demande) | EAN-13/8, UPC-A, Code 128, DataMatrix sur tous navigateurs (BarcodeDetector absent sous Windows/Firefox). |
| Exports | CSV maison ; xlsx maison (OOXML minimal + `fflate`) ; PDF `pdfkit` + police embarquée Atkinson Hyperlegible (OFL) | SheetJS (npm obsolète) et exceljs (dépendances lourdes) écartés. |
| E-mail | `nodemailer` (0 dépendance transitive) | Standard, maintenu. |
| TLS | **HTTPS par défaut** avec **CA locale à contraintes de nom** générée au 1er démarrage (`@peculiar/x509`) | La webcam exige un contexte sécurisé ; HTTP LAN refusé (voir 5.10). |
| Sessions | **Sessions serveur** en base, cookie `__Host-` ; pas de JWT | Révocation immédiate, pas de secret de signature à gérer, pas de jeton lisible par JS. |
| Plateformes serveur | **Windows 10/11 x64 et macOS Intel + Apple Silicon à l'identique** (EF-100), Linux x64/arm64 en bonus | Même code, **zéro module natif** (vérifié en CI) : seul le binaire Node diffère par OS. |
| Distribution | Exécutable unique (Node SEA) par cible ; installateur Windows (Inno Setup + service WinSW), `.pkg` macOS (LaunchDaemon) ; systemd ; image Docker optionnelle (§1.1) | « Un double-clic », démarrage automatique en service, aucune base externe. |
| Hors ligne | **Zéro dépendance Internet** (EF-101) ; e-mails en **file d'attente persistante** réessayés ; **PWA** (service worker écrit à la main + IndexedDB natif) : consultation lecture seule du dernier instantané si serveur/LAN indisponible (EF-102/103, §7.1) | Aucune bibliothèque PWA (Workbox écarté : surface inutile). |
| Accès distant | **Module optionnel, désactivé par défaut** : sidecar Go `gs-remote` (bibliothèque `tsnet`) embarqué dans l'installeur, publication via **Tailscale Funnel** ; appareils appairés par QR code + 2FA TOTP obligatoire (§10) | Tunnel sortant, TLS terminé sur le PC du cabinet (le relais ne voit que du chiffré), ni domaine ni port à ouvrir ; processus séparé, coupable sans impact local (EF-114). |
| Tests | Vitest (unitaires + intégration via `fastify.inject`), Playwright + axe-core (E2E, accessibilité) | — |

Dépendances de production (liste fermée, tout ajout = ADR) :
- `server` : `fastify`, `@fastify/cookie`, `zod`, `nodemailer`, `pdfkit`, `fflate`, `@peculiar/x509`.
- `web` : `react`, `react-dom`, `react-router`, `zod`, `zxing-wasm`, `uqr` (QR code SVG, 0 dépendance, pour l'appairage §10).
- `remote-sidecar` (Go, binaire séparé, utilisé seulement si l'accès distant est activé) : `tailscale.com/tsnet` (BSD-3), version épinglée.
- TOTP implémenté avec `node:crypto` (RFC 6238, ~60 lignes testées sur les vecteurs RFC). Passkeys WebAuthn en V1.1 (`@simplewebauthn/server`, ADR à venir).
- Pas de `@fastify/static` (fichiers servis depuis une table en mémoire, compatible SEA), pas de limiteur externe (limiteur maison, mono-processus).

## 1. Vue d'ensemble

```
 Poste A (navigateur) ─┐                 PC serveur du cabinet
 Poste B (tablette)  ──┼── HTTPS :8443 ──►  gestion-stock (1 processus Node)
 PC serveur (localhost)┘   HTTP :8080 → redirection + téléchargement CA
                                           ├─ Fastify : API /api/v1 + SPA statique
                                           ├─ Planificateur interne (tick 60 s)
                                           ├─ SQLite (data/stock.db, WAL)
                                           └─ data/keys, data/tls, data/backups, data/logs
                                           ──► SMTP (optionnel, seule sortie réseau)
```

- Un seul processus, une seule connexion SQLite d'écriture. `node:sqlite` est synchrone : chaque transaction est une fonction **synchrone** (`withTx`) en `BEGIN IMMEDIATE` ; aucun `await` dans une transaction (règle ESLint + type `(tx) => T` sans Promise).
- Même origine pour l'API et la SPA → aucun en-tête CORS n'est jamais émis.
- Répertoire de données : Windows `%ProgramData%\GestionStock`, Linux `/var/lib/gestion-stock`, macOS `/Library/Application Support/GestionStock`, Docker `/data`. Surchargeable par `--data-dir` / `GS_DATA_DIR`.
- Commandes CLI de l'exécutable : `start` (défaut), `print-setup-token`, `reset-admin <identifiant>` (crée un mot de passe temporaire ; exige l'accès au compte système du service ; audité), `verify-backup <fichier>`, `version`.
- Aucune télémétrie, aucune requête sortante hors SMTP configuré. Aucune ressource externe (polices, scripts, CDN, vérification de mise à jour) dans la SPA ni le serveur : toutes les fonctions (stocks, péremptions, alertes, mouvements, exports, sauvegardes) marchent Internet coupé (EF-101) ; seul l'e-mail est différé (file `email_outbox`, §6).

### 1.1 Plateformes et packaging (EF-100)

> **Application de bureau (ADR 0080)** : le mode d'installation principal est désormais une
> application Electron (`desktop/`) pour Windows (NSIS par utilisateur) et macOS (DMG + zip, arm64
> et x64), Linux en bonus (AppImage). Le « poste principal » lance l'exécutable SEA ci-dessous en
> processus enfant (données dans le dossier utilisateur) ; les « postes secondaires » affichent le
> poste principal en HTTPS avec la CA du cabinet épinglée. Le tableau ci-dessous décrit les
> installateurs « service », conservés pour les intégrateurs.

| Cible | Binaire | Installation | Service au démarrage | Données |
|---|---|---|---|---|
| Windows 10/11 x64 | `gestion-stock.exe` (SEA) | `GestionStock-Setup-x.y.z.exe` (Inno Setup) : copie, ACL `icacls` du dossier data (compte virtuel `NT SERVICE\GestionStock` + Administrateurs), règle pare-feu profil **Privé** sur 8443/8080, raccourci « Ouvrir le stock », affichage du jeton d'installation | WinSW (MIT, .NET 4.x présent par défaut) en démarrage automatique, redémarrage sur échec | `%ProgramData%\GestionStock` |
| macOS 13+ Intel (x64) et Apple Silicon (arm64) | `gestion-stock` SEA par architecture (pas de binaire universel : plus simple, testé séparément) | `GestionStock-x.y.z-{arm64,x64}.pkg` (pkgbuild/productbuild) : utilisateur système `_gestionstock`, droits 0700 sur data, raccourci Web dans Applications, affichage du jeton | LaunchDaemon `/Library/LaunchDaemons/fr.gestion-stock.plist` (`RunAtLoad`, `KeepAlive`) | `/Library/Application Support/GestionStock` |
| Linux x64/arm64 (bonus) | SEA | archive + `install.sh` (utilisateur système, unité systemd) ; `.deb` plus tard | systemd `gestion-stock.service` (durci : `ProtectSystem=strict`, `NoNewPrivileges`, `ReadWritePaths=/var/lib/gestion-stock`) | `/var/lib/gestion-stock` |
| Docker (option) | image distroless Node 24, non-root, rootfs lecture seule | `docker compose up -d` | `restart: unless-stopped` | volume `/data` |

- Construction : CI matricielle sur runners natifs (`windows-latest`, `macos-15-intel` Intel, `macos-15` arm64, `ubuntu-latest`) ; `build-sea.mjs` emballe le serveur (esbuild, un fichier), la SPA compilée, le WASM zxing et les polices comme **assets SEA** (`node:sea.getAsset`) ; les tests d'intégration tournent sur les 3 OS.
- Le sidecar `gs-remote` (Go, compilé pour les 4 cibles, signé comme l'exécutable principal) est installé à côté de `gestion-stock` mais ne s'exécute que si l'admin active l'accès distant (§10).
- Zéro natif : script CI `check-no-native.mjs` échoue si une dépendance de production contient `binding.gyp`, `*.node` ou un script `install`. Toutes les dépendances retenues sont du JavaScript pur.
- Différences OS confinées à `config.ts` (chemins) et `crypto/keystore.ts` (droits fichiers : `chmod 0600` POSIX ; ACL posées par l'installateur Windows). Fins de ligne, séparateurs de chemin et casse des noms de fichiers testés.
- Signature : Windows Authenticode (SignPath Foundation, OSS) ; macOS : le binaire SEA doit être re-signé (`codesign --remove-signature` puis signature Developer ID) et notarisé — **compte Apple Developer requis (99 $/an), à budgéter** ; à défaut, procédure documentée d'ouverture manuelle (Gatekeeper). Mise à jour = réinstallation du paquet (sauvegarde + migration automatiques au démarrage, ENF-34).

## 2. Arborescence du dépôt

```
logiciel-gestion/
├── LICENSE                      # AGPL-3.0-or-later
├── README.md  SECURITY.md  CHANGELOG.md
├── package.json                 # npm workspaces: shared, server, web, desktop, e2e ; scripts racine
├── package-lock.json            # obligatoire, npm ci uniquement
├── .npmrc                       # ignore-scripts=true, engine-strict=true, save-exact=true
├── tsconfig.base.json  eslint.config.js  .prettierrc
├── .github/workflows/ ci.yml release.yml
├── docs/
│   ├── 01-besoins.md  02-architecture.md
│   ├── adr/                     # 0001-stack.md, 0002-tls-ca-locale.md, 0003-scrypt.md, ...
│   ├── securite/modele-menaces.md  securite/asvs-l2-matrice.md
│   ├── guide-installation.md  guide-administrateur.md  guide-utilisateur.md
│   └── rgpd/registre-traitement.md  accessibilite/declaration.md
├── shared/                      # code pur, sans E/S, utilisable client + serveur
│   └── src/
│       ├── contracts/  routes.ts  errors.ts  enums.ts  pagination.ts
│       ├── schemas/    common.ts auth.ts users.ts catalog.ts locations.ts kits.ts
│       │               stock.ts inventory.ts alerts.ts settings.ts email.ts backup.ts imports.ts
│       ├── barcode/    gtin.ts gs1.ts normalize.ts index.ts (+ *.test.ts, fixtures/)
│       ├── domain/     fefo.ts alert-rules.ts dates.ts packaging.ts order-suggestions.ts
│       └── i18n/       fr.ts    # libellés et messages d'erreur (codes → texte)
├── server/
│   └── src/
│       ├── main.ts  cli.ts  config.ts  app.ts          # app.ts = buildApp(options) testable
│       ├── http/       register-route.ts access.ts session.ts csrf.ts security-headers.ts
│       │               host-guard.ts ip-guard.ts rate-limit.ts body-limits.ts errors.ts static.ts
│       ├── db/         connection.ts tx.ts migrate.ts integrity.ts
│       │               migrations/0001_init.sql 0002_seed.sql ...
│       ├── crypto/     keystore.ts password.ts aead.ts tokens.ts backup-crypto.ts recovery-code.ts
│       ├── tls/        ca.ts server-cert.ts lan-addresses.ts
│       ├── modules/<module>/ routes.ts service.ts repo.ts *.test.ts
│       │     setup auth users categories products locations kits stock inventory
│       │     alerts email exports imports settings audit backup system mfa remote
│       ├── jobs/       scheduler.ts daily-recompute.ts email-digest.ts email-outbox.ts auto-backup.ts housekeeping.ts
│       ├── export/     csv.ts xlsx.ts pdf.ts sanitize.ts report-definitions.ts
│       └── assets/     fonts/ common-passwords.txt (10 000 entrées)
│   └── test/           helpers/test-app.ts integration/ security/
├── web/
│   ├── index.html  vite.config.ts  public/manifest.webmanifest  public/icons/
│   └── src/
│       ├── main.tsx  app.tsx  router.tsx
│       ├── api/        client.ts  use-query.ts  errors.ts     # client typé depuis shared/contracts/routes.ts
│       ├── design/     tokens.css base.css icons/ components/
│       │               (Button BigAction Field NumberField DateField Select Dialog ConfirmDialog Toast
│       │                StatusBadge DataTable CardList Banner Stepper EmptyState Pagination SkipLink)
│       ├── scan/       use-keyboard-wedge.ts ScanField.tsx CameraScanner.tsx zxing-loader.ts feedback.ts
│       ├── offline/    sw.ts sync.ts store.ts (IndexedDB) connectivity.ts OfflineBanner.tsx local-lookup.ts
│       ├── features/   setup auth dashboard products lots entries exits transfers inventory kits
│       │               alerts orders movements exports account help
│       │               admin/(users categories locations import settings email backups audit system)
│       └── i18n/fr.ts
├── e2e/                playwright.config.ts tests/ fixtures/(camera-datamatrix.y4m, csv/)
├── remote-sidecar/     go.mod main.go relay.go control.go (protocole JSON stdin/stdout) *_test.go
├── packaging/
│   ├── sea/ sea-config.json build-sea.mjs
│   ├── windows/ installer.iss winsw.xml firewall.ps1
│   ├── linux/ gestion-stock.service postinst.sh
│   ├── macos/ fr.gestion-stock.plist build-pkg.sh scripts/postinstall entitlements.plist
│   └── docker/ Dockerfile compose.yaml
└── scripts/            check-licenses.mjs  check-no-native.mjs  sbom.mjs  release-checksums.mjs
```

## 3. Modèle de données (SQLite)

Conventions : horodatages en texte ISO-8601 UTC (`2026-11-27T08:15:00.000Z`) ; dates de péremption `YYYY-MM-DD` (jour local, valable jusqu'à la fin du jour, invariant 4.3-5) ; quantités **entières dans l'unité de stock** ; booléens `INTEGER CHECK (x IN (0,1))` (noté `BOOL` ci-dessous, à développer tel quel dans le SQL). PRAGMA à chaque ouverture : `foreign_keys=ON`, `journal_mode=WAL`, `synchronous=FULL`, `busy_timeout=5000`, `trusted_schema=OFF`, `application_id=0x47535431` ('GST1').

Migrations : fichiers `NNNN_nom.sql` immuables, appliqués dans l'ordre dans une transaction chacun, consignés dans `schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, sha256 TEXT NOT NULL, applied_at TEXT NOT NULL)`. Somme de contrôle différente → refus de démarrer. Sauvegarde automatique avant toute migration (ENF-34). Pas de migration descendante : on restaure la sauvegarde.

```sql
-- 0001_init.sql (extraits normatifs ; BOOL = INTEGER NOT NULL DEFAULT 0 CHECK (col IN (0,1)))

CREATE TABLE users (
  id                   INTEGER PRIMARY KEY,
  username             TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(username) BETWEEN 3 AND 64),
  display_name         TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
  role                 TEXT NOT NULL CHECK (role IN ('admin','user')),
  password_hash        TEXT NOT NULL,              -- '$scrypt$v=1$ln=17,r=8,p=1$<sel b64>$<hash b64>'
  must_change_password BOOL,
  is_active            INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  is_anonymized        BOOL,                       -- RGPD : nom → 'Ancien utilisateur #id'
  failed_logins        INTEGER NOT NULL DEFAULT 0 CHECK (failed_logins >= 0),
  locked_until         TEXT,
  password_changed_at  TEXT NOT NULL,
  last_login_at        TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);
CREATE TRIGGER users_never_deleted BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;

CREATE TABLE sessions (
  token_hash   TEXT PRIMARY KEY,                   -- SHA-256 hex du jeton ; jeton brut jamais stocké
  user_id      INTEGER NOT NULL REFERENCES users(id),
  csrf_token   TEXT NOT NULL,                      -- 32 octets aléatoires base64url
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,                      -- mis à jour au plus 1 fois / 60 s
  expires_at   TEXT NOT NULL,                      -- expiration absolue (created_at + 12 h)
  ip           TEXT NOT NULL,
  user_agent   TEXT CHECK (user_agent IS NULL OR length(user_agent) <= 300)
) WITHOUT ROWID;
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expires ON sessions(expires_at);

CREATE TABLE settings (                            -- clés en liste blanche dans shared/schemas/settings.ts
  key        TEXT PRIMARY KEY CHECK (length(key) <= 64),
  value_json TEXT NOT NULL CHECK (json_valid(value_json) AND length(value_json) <= 4096),
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id)
);

CREATE TABLE secrets (                             -- chiffrés AES-256-GCM (clé dérivée de data/keys/master.key)
  name       TEXT PRIMARY KEY CHECK (name IN ('smtp_password','tls_ca_key','backup_private_key_wrapped')),
  key_id     TEXT NOT NULL,                        -- version de clé (rotation)
  nonce      BLOB NOT NULL CHECK (length(nonce) = 12),
  ciphertext BLOB NOT NULL,
  tag        BLOB NOT NULL CHECK (length(tag) = 16),
  updated_at TEXT NOT NULL
);

CREATE TABLE categories (
  id                      INTEGER PRIMARY KEY,
  name                    TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(name) BETWEEN 1 AND 60),
  default_tracks_lot      BOOL,
  default_expiry_required BOOL,
  is_archived             BOOL,
  created_at              TEXT NOT NULL
);

CREATE TABLE products (
  id              INTEGER PRIMARY KEY,
  name            TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  name_search     TEXT NOT NULL,                   -- minuscules sans accents (calculé par le serveur)
  category_id     INTEGER NOT NULL REFERENCES categories(id),
  stock_unit      TEXT NOT NULL DEFAULT 'unité' CHECK (length(stock_unit) BETWEEN 1 AND 30),
  pack_size       INTEGER NOT NULL DEFAULT 1 CHECK (pack_size BETWEEN 1 AND 100000),
  low_threshold   INTEGER NOT NULL DEFAULT 0 CHECK (low_threshold >= 0),
  target_qty      INTEGER NOT NULL DEFAULT 0 CHECK (target_qty >= 0),
  supplier        TEXT CHECK (supplier IS NULL OR length(supplier) <= 100),
  tracks_lot      BOOL, expiry_required BOOL, cold_chain BOOL, narcotic BOOL, sample BOOL,
  had_stock       BOOL,                            -- passe à 1 à la 1re entrée (règle Rupture §5.1)
  notes           TEXT CHECK (notes IS NULL OR length(notes) <= 140),   -- EF-92
  is_archived     BOOL,
  version         INTEGER NOT NULL DEFAULT 1,      -- verrouillage optimiste (PATCH)
  created_by      INTEGER NOT NULL REFERENCES users(id),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX products_search ON products(name_search) WHERE is_archived = 0;
CREATE INDEX products_category ON products(category_id);

CREATE TABLE barcodes (
  id         INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  type       TEXT NOT NULL CHECK (type IN ('EAN13','EAN8','UPCA','CIP13','GTIN14','INTERNAL')),
  value      TEXT NOT NULL CHECK (length(value) BETWEEN 1 AND 64),   -- tel que saisi
  normalized TEXT NOT NULL UNIQUE,     -- GTIN-14 (14 chiffres) pour tous types GS1 ; 'INT:'||value sinon
  created_at TEXT NOT NULL,
  CHECK (type = 'INTERNAL' OR (length(normalized) = 14 AND normalized NOT GLOB '*[^0-9]*'))
);
CREATE INDEX barcodes_product ON barcodes(product_id);
-- Unicité globale (EF-13) : pour réutiliser le code d'un produit archivé, l'admin le retire d'abord.

CREATE TABLE locations (
  id                INTEGER PRIMARY KEY,
  name              TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(name) BETWEEN 1 AND 60),
  type              TEXT NOT NULL CHECK (type IN ('salle_soin','reserve','frigo','trousse_urgence','trousse_visite','autre')),
  check_period_days INTEGER CHECK (check_period_days IS NULL OR check_period_days BETWEEN 1 AND 365),
  is_archived       BOOL,
  created_at        TEXT NOT NULL,
  CHECK (check_period_days IS NULL OR type IN ('trousse_urgence','trousse_visite'))
);

CREATE TABLE lots (
  id                INTEGER PRIMARY KEY,
  product_id        INTEGER NOT NULL REFERENCES products(id),
  lot_number        TEXT NOT NULL DEFAULT '' CHECK (length(lot_number) <= 20),  -- '' = sans lot
  expiry_date       TEXT CHECK (expiry_date IS NULL OR date(expiry_date) IS expiry_date),
  first_received_at TEXT NOT NULL,
  created_at        TEXT NOT NULL
);
CREATE UNIQUE INDEX lots_identity ON lots(product_id, lot_number, COALESCE(expiry_date, ''));
CREATE INDEX lots_expiry ON lots(expiry_date) WHERE expiry_date IS NOT NULL;

CREATE TABLE _apply_ctx (id INTEGER PRIMARY KEY CHECK (id = 1), active BOOL);  -- ligne unique (id=1, active=0)

CREATE TABLE stock_lines (                         -- quantité matérialisée, modifiable UNIQUEMENT par trigger
  lot_id      INTEGER NOT NULL REFERENCES lots(id),
  location_id INTEGER NOT NULL REFERENCES locations(id),
  quantity    INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),            -- invariant 4.3-1
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (lot_id, location_id)
) WITHOUT ROWID;
CREATE INDEX stock_lines_location ON stock_lines(location_id) WHERE quantity > 0;
CREATE TRIGGER stock_lines_guard_upd BEFORE UPDATE ON stock_lines
  WHEN (SELECT active FROM _apply_ctx WHERE id = 1) = 0 BEGIN SELECT RAISE(ABORT,'STOCK_DIRECT_WRITE'); END;
CREATE TRIGGER stock_lines_guard_ins BEFORE INSERT ON stock_lines
  WHEN NEW.quantity <> 0 BEGIN SELECT RAISE(ABORT,'STOCK_DIRECT_WRITE'); END;
CREATE TRIGGER stock_lines_guard_del BEFORE DELETE ON stock_lines BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;

CREATE TABLE inventory_sessions (
  id             INTEGER PRIMARY KEY,
  location_id    INTEGER REFERENCES locations(id),   -- NULL = inventaire global
  status         TEXT NOT NULL CHECK (status IN ('EN_COURS','VALIDEE','ANNULEE')),
  zero_uncounted BOOL,                               -- EF-43
  started_by     INTEGER NOT NULL REFERENCES users(id),
  started_at     TEXT NOT NULL,
  closed_by      INTEGER REFERENCES users(id),
  closed_at      TEXT,
  CHECK ((status = 'EN_COURS') = (closed_at IS NULL))
);
CREATE UNIQUE INDEX inventory_one_open ON inventory_sessions(COALESCE(location_id, 0)) WHERE status = 'EN_COURS';
-- Le service refuse aussi une session globale si une session d'emplacement est ouverte (et inversement).

CREATE TABLE inventory_lines (
  session_id   INTEGER NOT NULL REFERENCES inventory_sessions(id),
  lot_id       INTEGER NOT NULL REFERENCES lots(id),
  location_id  INTEGER NOT NULL REFERENCES locations(id),
  counted_qty  INTEGER NOT NULL CHECK (counted_qty BETWEEN 0 AND 1000000),
  counted_by   INTEGER NOT NULL REFERENCES users(id),
  counted_at   TEXT NOT NULL,
  PRIMARY KEY (session_id, lot_id, location_id)
) WITHOUT ROWID;
-- Théorique = stock_lines courant ; à la validation, écart = compté − stock courant (mouvements pendant le comptage pris en compte).
-- Triggers : UPDATE/INSERT/DELETE refusés si la session n'est plus EN_COURS.

CREATE TABLE movements (
  id                   INTEGER PRIMARY KEY,
  operation_id         TEXT NOT NULL CHECK (length(operation_id) = 36),   -- UUID v4 généré par le client (idempotence)
  line_no              INTEGER NOT NULL CHECK (line_no BETWEEN 1 AND 500),
  type                 TEXT NOT NULL CHECK (type IN ('ENTREE','SORTIE','TRANSFERT','REGULARISATION','ANNULATION')),
  lot_id               INTEGER NOT NULL REFERENCES lots(id),
  from_location_id     INTEGER REFERENCES locations(id),
  to_location_id       INTEGER REFERENCES locations(id),
  quantity             INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
  reason               TEXT CHECK (reason IS NULL OR reason IN
                         ('SOIN','PERIME','CASSE','PERTE','DON','AUTRE','INVENTAIRE','CORRECTION','CONTROLE_TROUSSE')),
  note                 TEXT CHECK (note IS NULL OR length(note) <= 140),
  fefo_override        BOOL,
  cancels_movement_id  INTEGER UNIQUE REFERENCES movements(id),           -- un mouvement n'est annulé qu'une fois
  inventory_session_id INTEGER REFERENCES inventory_sessions(id),
  user_id              INTEGER NOT NULL REFERENCES users(id),
  occurred_at          TEXT NOT NULL,     -- date métier (réception) ; défaut = created_at
  created_at           TEXT NOT NULL,
  UNIQUE (operation_id, line_no),
  CHECK ((type = 'ANNULATION') = (cancels_movement_id IS NOT NULL)),
  CHECK (
    (type = 'ENTREE'         AND from_location_id IS NULL AND to_location_id IS NOT NULL) OR
    (type = 'SORTIE'         AND from_location_id IS NOT NULL AND to_location_id IS NULL AND reason IS NOT NULL) OR
    (type = 'TRANSFERT'      AND from_location_id IS NOT NULL AND to_location_id IS NOT NULL
                             AND from_location_id <> to_location_id) OR
    (type = 'REGULARISATION' AND (from_location_id IS NULL) <> (to_location_id IS NULL) AND reason IS NOT NULL) OR
    (type = 'ANNULATION'     AND (from_location_id IS NOT NULL OR to_location_id IS NOT NULL))
  )
);
CREATE INDEX movements_lot ON movements(lot_id);
CREATE INDEX movements_created ON movements(created_at);
CREATE INDEX movements_user ON movements(user_id, created_at);
CREATE INDEX movements_type ON movements(type, created_at);
CREATE INDEX movements_inventory ON movements(inventory_session_id) WHERE inventory_session_id IS NOT NULL;

-- Garde-fous : stock source suffisant, annulation = inverse exact d'un mouvement non annulation.
CREATE TRIGGER movements_check_source BEFORE INSERT ON movements WHEN NEW.from_location_id IS NOT NULL BEGIN
  SELECT RAISE(ABORT,'STOCK_INSUFFICIENT') WHERE COALESCE((SELECT quantity FROM stock_lines
    WHERE lot_id = NEW.lot_id AND location_id = NEW.from_location_id), 0) < NEW.quantity;
END;
CREATE TRIGGER movements_check_cancel BEFORE INSERT ON movements WHEN NEW.type = 'ANNULATION' BEGIN
  SELECT RAISE(ABORT,'INVALID_CANCELLATION') WHERE NOT EXISTS (SELECT 1 FROM movements o
    WHERE o.id = NEW.cancels_movement_id AND o.type <> 'ANNULATION' AND o.lot_id = NEW.lot_id
      AND o.quantity = NEW.quantity AND o.from_location_id IS NEW.to_location_id
      AND o.to_location_id IS NEW.from_location_id);
END;
-- Application atomique : seule voie d'écriture de stock_lines.
CREATE TRIGGER movements_apply AFTER INSERT ON movements BEGIN
  UPDATE _apply_ctx SET active = 1 WHERE id = 1;
  UPDATE stock_lines SET quantity = quantity - NEW.quantity, updated_at = NEW.created_at
    WHERE NEW.from_location_id IS NOT NULL AND lot_id = NEW.lot_id AND location_id = NEW.from_location_id;
  INSERT OR IGNORE INTO stock_lines(lot_id, location_id, quantity, updated_at)
    SELECT NEW.lot_id, NEW.to_location_id, 0, NEW.created_at WHERE NEW.to_location_id IS NOT NULL;
  UPDATE stock_lines SET quantity = quantity + NEW.quantity, updated_at = NEW.created_at
    WHERE NEW.to_location_id IS NOT NULL AND lot_id = NEW.lot_id AND location_id = NEW.to_location_id;
  UPDATE products SET had_stock = 1
    WHERE NEW.to_location_id IS NOT NULL AND had_stock = 0 AND id = (SELECT product_id FROM lots WHERE id = NEW.lot_id);
  UPDATE _apply_ctx SET active = 0 WHERE id = 1;
END;
CREATE TRIGGER movements_no_update BEFORE UPDATE ON movements BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER movements_no_delete BEFORE DELETE ON movements BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;

CREATE TABLE kit_items (                           -- contenu attendu d'une trousse (EF-60)
  location_id INTEGER NOT NULL REFERENCES locations(id),
  product_id  INTEGER NOT NULL REFERENCES products(id),
  target_qty  INTEGER NOT NULL CHECK (target_qty BETWEEN 1 AND 10000),
  PRIMARY KEY (location_id, product_id)
) WITHOUT ROWID;

CREATE TABLE kit_checks (                          -- immuable (triggers no_update/no_delete)
  id          INTEGER PRIMARY KEY,
  location_id INTEGER NOT NULL REFERENCES locations(id),
  user_id     INTEGER NOT NULL REFERENCES users(id),
  checked_at  TEXT NOT NULL,
  result      TEXT NOT NULL CHECK (result IN ('CONFORME','NON_CONFORME')),
  note        TEXT CHECK (note IS NULL OR length(note) <= 140)
);
CREATE INDEX kit_checks_location ON kit_checks(location_id, checked_at);
CREATE TABLE kit_check_lines (                     -- immuable
  check_id       INTEGER NOT NULL REFERENCES kit_checks(id),
  product_id     INTEGER NOT NULL REFERENCES products(id),
  expected_qty   INTEGER NOT NULL CHECK (expected_qty >= 0),
  present_qty    INTEGER NOT NULL CHECK (present_qty >= 0),
  nearest_expiry TEXT,
  conforming     BOOL,
  PRIMARY KEY (check_id, product_id)
) WITHOUT ROWID;

CREATE TABLE alerts (
  id                INTEGER PRIMARY KEY,
  type              TEXT NOT NULL CHECK (type IN ('RUPTURE','STOCK_BAS','PEREMPTION_PROCHE','PERIME',
                                                 'CONTROLE_TROUSSE_RETARD','TROUSSE_INCOMPLETE')),
  dedup_key         TEXT NOT NULL CHECK (length(dedup_key) <= 100),   -- ex. 'PERIME|lot:42', 'STOCK_BAS|product:7'
  product_id        INTEGER REFERENCES products(id),
  lot_id            INTEGER REFERENCES lots(id),
  location_id       INTEGER REFERENCES locations(id),
  tier_days         INTEGER CHECK (tier_days IS NULL OR tier_days BETWEEN 0 AND 365),
  severity          TEXT NOT NULL CHECK (severity IN ('info','warning','critical')),
  status            TEXT NOT NULL CHECK (status IN ('ACTIVE','RESOLUE')),
  details_json      TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
  first_detected_at TEXT NOT NULL,
  last_detected_at  TEXT NOT NULL,
  last_changed_at   TEXT NOT NULL,                -- création ou aggravation (base du récap e-mail)
  last_notified_at  TEXT,
  resolved_at       TEXT,
  CHECK ((status = 'RESOLUE') = (resolved_at IS NOT NULL))
);
CREATE UNIQUE INDEX alerts_active_key ON alerts(dedup_key) WHERE status = 'ACTIVE';
CREATE INDEX alerts_status ON alerts(status, severity);
CREATE INDEX alerts_product ON alerts(product_id);

CREATE TABLE job_runs (
  job         TEXT NOT NULL CHECK (job IN ('daily-recompute','email-digest','email-outbox','auto-backup','housekeeping','cert-check')),
  run_key     TEXT NOT NULL,                       -- date locale 'YYYY-MM-DD' (ou heure pour housekeeping)
  status      TEXT NOT NULL CHECK (status IN ('RUNNING','OK','ECHEC','IGNORE')),
  attempts    INTEGER NOT NULL DEFAULT 1 CHECK (attempts BETWEEN 1 AND 10),
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  error       TEXT CHECK (error IS NULL OR length(error) <= 500),   -- message nettoyé, jamais de secret
  PRIMARY KEY (job, run_key)
) WITHOUT ROWID;

CREATE TABLE email_outbox (                        -- file persistante (EF-101) : survit aux redémarrages
  id              INTEGER PRIMARY KEY,
  kind            TEXT NOT NULL CHECK (kind IN ('DIGEST','REMINDER','SECURITY')),  -- SECURITY : nouvel appareil, mise en sommeil (§10)
  run_key         TEXT NOT NULL,                   -- date locale du récap
  recipients_json TEXT NOT NULL CHECK (json_valid(recipients_json)),
  subject         TEXT NOT NULL CHECK (length(subject) <= 200),
  body_text       TEXT NOT NULL,
  body_html       TEXT NOT NULL,
  alert_ids_json  TEXT NOT NULL CHECK (json_valid(alert_ids_json)),
  status          TEXT NOT NULL CHECK (status IN ('EN_ATTENTE','ENVOYE','REMPLACE','ABANDONNE')),
  attempts        INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TEXT NOT NULL,
  last_error      TEXT CHECK (last_error IS NULL OR length(last_error) <= 500),
  created_at      TEXT NOT NULL,
  sent_at         TEXT
);
CREATE INDEX email_outbox_due ON email_outbox(status, next_attempt_at);

CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ts          TEXT NOT NULL,
  user_id     INTEGER REFERENCES users(id),        -- NULL = système ou anonyme (échec de connexion)
  action      TEXT NOT NULL CHECK (length(action) <= 64),
  entity_type TEXT CHECK (entity_type IS NULL OR length(entity_type) <= 32),
  entity_id   TEXT CHECK (entity_id IS NULL OR length(entity_id) <= 64),
  ip          TEXT CHECK (ip IS NULL OR length(ip) <= 45),
  data_json   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data_json) AND length(data_json) <= 16384),  -- avant/après
  prev_hmac   TEXT NOT NULL,                       -- hmac de la ligne précédente ('0'*64 pour la 1re)
  hmac        TEXT NOT NULL UNIQUE                 -- HMAC-SHA256(clé audit, prev_hmac || JSON canonique de la ligne)
);
CREATE INDEX audit_ts ON audit_log(ts);
CREATE INDEX audit_user ON audit_log(user_id, ts);
CREATE INDEX audit_action ON audit_log(action, ts);
CREATE TABLE _audit_purge (cutoff TEXT NOT NULL);  -- vide hors purge
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log
  WHEN NOT EXISTS (SELECT 1 FROM _audit_purge WHERE OLD.ts < cutoff) BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
```

`0002_seed.sql` : 6 catégories (EF-11, drapeaux par défaut : Médicament/Vaccin lot+péremption ; Consommable péremption ; Hygiène/Ménager/Autre aucun), ligne `_apply_ctx`, réglages par défaut. Les 4 emplacements par défaut (EF-30) sont créés par l'assistant.

Règles d'intégrité complémentaires (service `stock`) :
- Toute écriture de stock passe par `INSERT INTO movements` dans `withTx`. Les erreurs `RAISE` sont traduites en `AppError` (`STOCK_INSUFFICIENT` → 409 avec `available`).
- Produit `tracks_lot=1` → `lot_number` non vide ; `expiry_required=1` → `expiry_date` non nulle (EF-12, contrôlé dans le service car dépend du produit).
- `GET /system/integrity` : `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, et rapprochement `stock_lines.quantity = Σ(to) − Σ(from)` sur `movements` ; exécuté aussi chaque nuit (job housekeeping), écart → alerte admin + audit `INTEGRITY_MISMATCH`.

## 4. API REST

### 4.1 Conventions
- Préfixe `/api/v1`. JSON UTF-8 uniquement ; `Content-Type: application/json` obligatoire si corps (sinon 415), sauf import CSV (`text/csv`) et restauration (`application/octet-stream`).
- Méthodes modifiantes (POST/PUT/PATCH/DELETE) : en-tête `X-CSRF-Token` + contrôle `Origin` (voir 5.4).
- Accès : `public` (sans session), `auth` (tout compte actif), `admin`. Règles objet précisées entre crochets.
- Si `must_change_password=1` : seules `GET /auth/me`, `POST /auth/password`, `POST /auth/logout` sont permises (403 `PASSWORD_CHANGE_REQUIRED`).
- Erreur : `{ "error": { "code": "STOCK_INSUFFICIENT", "message": "Stock insuffisant : 3 disponibles", "fields"?: { "quantity": "..." }, "details"?: {...} } }`. Codes dans `shared/contracts/errors.ts` ; jamais de pile d'appels ni de SQL.
- Listes : `?page=1&pageSize=50` (max 200) → `{ items, total, page, pageSize }`. Tri par liste blanche `?sort=name|-expiry`.
- Idempotence : les opérations de stock portent `operationId` (UUID v4 client) ; rejouer le même `operationId` par le même utilisateur renvoie 200 avec le résultat existant ; par un autre utilisateur → 409.

### 4.2 Routes (routes de l'accès distant et de la 2FA : §10.6)

| Méthode | Chemin | Accès | Corps → Réponse (résumé) |
|---|---|---|---|
| GET | /health | public | → `{status:'ok'}` (rien d'autre) |
| GET | /setup/status | public | → `{needsSetup}` |
| POST | /setup | public, seulement si 0 utilisateur | `{setupToken?, admin:{username,displayName,password}, cabinetName, timezone, createDefaultLocations}` → 201 `{user, csrfToken, recoveryCode}` ; jeton exigé hors loopback |
| POST | /auth/login | public | `{username,password}` → `{user, csrfToken, mustChangePassword}` ; 401 `INVALID_CREDENTIALS` uniforme |
| POST | /auth/logout | auth | → 204 |
| GET | /auth/me | auth | → `{user, csrfToken, publicSettings, idleTimeoutSec}` |
| POST | /auth/password | auth | `{currentPassword,newPassword}` → 204 ; autres sessions révoquées, session régénérée |
| GET | /users | admin | → liste (sans hash) |
| POST | /users | admin | `{username,displayName,role,temporaryPassword}` → 201 (must_change=1) |
| PATCH | /users/:id | admin | `{displayName?,role?,isActive?}` [refus si dernier admin actif] |
| POST | /users/:id/reset-password | admin | `{temporaryPassword}` → 204, sessions révoquées |
| POST | /users/:id/unlock | admin | → 204 |
| POST | /users/:id/anonymize | admin | `{confirm:true}` → 204 (désactive + anonymise) [pas soi-même] |
| GET | /users/:id/export | admin | → JSON données personnelles (RGPD) |
| GET | /categories | auth | → liste |
| POST / PATCH | /categories, /categories/:id | admin | `{name, defaultTracksLot, defaultExpiryRequired, isArchived?}` |
| GET | /locations | auth | `?includeArchived` → liste + `lastCheckAt`, `checkOverdueDays` |
| POST / PATCH | /locations, /locations/:id | admin | `{name,type,checkPeriodDays?,isArchived?}` |
| GET | /products | auth | `?q&categoryId&locationId&state&includeArchived&page` → `{id,name,category,totalQty,state,coldChain,narcotic,…}` |
| GET | /products/:id | auth | → produit + codes + lignes de stock (lot × emplacement) |
| POST | /products | auth | `{name,categoryId,stockUnit,packSize,lowThreshold,targetQty,supplier?,flags…,notes?,barcodes?[]}` → 201 (décision client 8.4-3) |
| PATCH | /products/:id | auth | champs modifiables + `version` → 409 `VERSION_CONFLICT` si périmé |
| POST | /products/:id/archive · /unarchive | admin | → 204 (« suppression » = archivage) |
| POST | /products/:id/barcodes | auth | `{value,type?}` → 201 ; 409 `BARCODE_TAKEN` + produit existant |
| DELETE | /products/:id/barcodes/:barcodeId | admin | → 204 |
| POST | /scan/resolve | auth | `{raw}` (≤ 256 car.) → `{parsed:{kind,gtin14?,lot?,expiry?,serial?}, product?, lot?, warnings[]}` ; 422 `INVALID_BARCODE` |
| GET | /stock | auth | `?locationId&categoryId&productId&expiresBefore&includeExpired` → lignes lot × emplacement avec état |
| GET | /orders/suggestions | auth | → lignes groupées par fournisseur (EF-81, échantillons exclus, trousses incluses EF-62) |
| POST | /movements/entries | auth | `{operationId, lines:[{productId,locationId,lotNumber?,expiryDate?,quantity,unit:'stock'|'pack',receivedAt?,note?,confirmColdChain?}]}` (1–50 lignes, 1 transaction) → 201 `{operationId, movements[]}` |
| POST | /movements/exits/preview | auth | `{productId,locationId,quantity}` → `{available, allocation:[{lotId,lotNumber,expiryDate,quantity}]}` |
| POST | /movements/exits | auth | `{operationId,productId,locationId,quantity,reason,lotId?,confirmFefoOverride?,note?}` → 201 ; FEFO multi-lots si `lotId` absent |
| POST | /movements/transfers | auth | `{operationId,lotId,fromLocationId,toLocationId,quantity,note?}` → 201 |
| POST | /movements/adjustments | admin | `{operationId,lotId,locationId,newQuantity,note}` → 201 (REGULARISATION motif CORRECTION) |
| POST | /movements/:id/cancel | auth [auteur < 24 h, sinon admin] | `{note}` → 201 mouvement ANNULATION ; 409 si déjà annulé ou stock insuffisant |
| GET | /movements | auth | `?productId&lotId&locationId&userId&type&from&to&page` |
| POST | /inventories | auth | `{locationId|null}` → 201 |
| GET | /inventories · /inventories/:id | auth | liste ; détail = théorique, compté, écart par ligne |
| PUT | /inventories/:id/lines | auth | `{lotId?|{productId,lotNumber,expiryDate}, locationId, countedQty}` → ligne (upsert) |
| POST | /inventories/:id/validate | auth | `{zeroUncounted, confirm:true}` → `{movementsCreated}` |
| POST | /inventories/:id/cancel | auth [auteur ou admin] | → 204 |
| GET | /locations/:id/kit-items | auth | → contenu attendu |
| PUT | /locations/:id/kit-items | admin | `{items:[{productId,targetQty}]}` (remplacement complet, audité avant/après) |
| GET | /locations/:id/kit-checks/prepare | auth | → attendu vs présent, péremption la plus proche |
| POST | /locations/:id/kit-checks | auth | `{lines:[{productId,presentQty}], note?}` → 201 contrôle |
| GET | /locations/:id/kit-checks | auth | → historique |
| GET | /alerts | auth | `?status&type&severity&page` |
| GET | /alerts/summary | auth | → `{critical,warning,info, byType}` (pastille EF-78) |
| POST | /alerts/recompute | admin | → `{created,updated,resolved}` |
| GET | /exports/:report | auth / admin | `:report` ∈ `stock`,`orders`,`expiry`,`inventory-{id}`,`kit-check-{id}` (auth) ; `movements`,`audit` (admin) ; `?format=csv|xlsx|pdf&…filtres` → fichier |
| GET | /imports/products/template.csv | admin | → modèle |
| POST | /imports/products | admin | corps `text/csv` ≤ 2 Mo, `?mode=dry-run|commit&token=` → rapport ligne à ligne / `{imported}` |
| GET / PATCH | /settings | admin | `{cabinetName,timezone,expiryTiers[1..4],defaultKitPeriodDays,sessionIdleMinutes,recomputeTime,auditRetentionYears,soundFeedback,offlineEnabled}` |
| GET | /settings/public | auth | sous-ensemble non sensible |
| GET / PUT | /settings/email | admin | `{enabled,host,port,security:'tls'|'starttls',username?,password?:string|null,from,recipients[≤5],sendTime}` ; GET renvoie `hasPassword`, jamais le mot de passe ; `password` absent = inchangé, `null` = effacé |
| POST | /settings/email/test | admin | `{to?}` → `{ok, message}` (message SMTP nettoyé) |
| GET | /audit | admin | `?userId&action&entityType&from&to&page` |
| GET | /audit/verify | admin | → `{ok, checked, firstBrokenId?}` |
| POST | /audit/purge | admin | `{confirm:true}` → supprime ce qui dépasse la rétention (défaut 3 ans) |
| GET / PUT | /settings/backup | admin | `{externalDir?, keep(1..90), dailyTime}` |
| GET | /backups | admin | → fichiers locaux + externes, taille, date |
| POST | /backups | admin | → 201 `{name}` |
| GET | /backups/:name | admin | téléchargement ; `:name` ⊂ `^gs-\d{8}-\d{6}(-[a-z]+)?\.gsbak$` |
| POST | /backups/restore/upload | admin | `application/octet-stream` ≤ 500 Mo → `{stagingId, createdAt, appVersion, cabinetName}` |
| POST | /backups/restore/:stagingId/apply | admin | `{recoveryCode, confirm:true}` → 200, toutes sessions révoquées |
| POST | /backups/recovery-code/rotate | admin | `{currentPassword}` → `{recoveryCode}` (nouvelle paire de clés) |
| GET | /system/info | admin | version, URLs LAN, empreinte CA, taille base, dernière sauvegarde/e-mail |
| GET | /system/integrity | admin | → résultat 3 contrôles |
| GET | /offline/snapshot | auth | `If-None-Match` → 304 ou instantané lecture seule (§7.1) + `ETag` ; compressé gzip |
| GET | /ca.crt | public (HTTP et HTTPS) | certificat CA (PEM) ; empreinte affichée à côté |

## 5. Sécurité (cible ASVS 4.0.3 L2 ; matrice dans `docs/securite/asvs-l2-matrice.md`)

### 5.1 Modèle de menace (résumé)
Attaquants : appareil quelconque du LAN (Wi-Fi invité, PC compromis), utilisateur authentifié malveillant (élévation verticale/horizontale), vol du PC, d'une sauvegarde ou d'une clé USB, fichier CSV piégé, compromission de la chaîne d'approvisionnement npm. Avec l'accès distant activé (§10) s'ajoutent : tout Internet (scan de l'URL publique), vol/perte d'un téléphone appairé, fournisseur du tunnel. Hors périmètre : attaquant administrateur du système hôte (il peut tout lire ; on le détecte au mieux via la chaîne d'audit).

### 5.2 Authentification
- scrypt `N=2^17, r=8, p=1, dkLen=32`, sel 16 octets, `maxmem=256 Mio` ; comparaison `timingSafeEqual`. Format versionné ; ré-hachage transparent à la connexion si paramètres changés. Sémaphore : 2 hachages simultanés, file ≤ 20, sinon 503 (anti-DoS mémoire).
- Mot de passe : 12 à 128 caractères (normalisation NFC), refus si dans `common-passwords.txt`, s'il contient l'identifiant ou le nom du cabinet ; aucune règle de composition ; collage et gestionnaires de mots de passe autorisés (WCAG 3.3.8).
- Identifiant inconnu : hachage factice pour temps constant ; message unique « Identifiant ou mot de passe incorrect, ou compte temporairement verrouillé ».
- Anti-force brute : par compte, verrouillage progressif après 5 échecs consécutifs (15 min, puis 30, 60, plafonné à 24 h ; remis à zéro au succès) ; par IP, 10 tentatives/min et 100/h (limiteur jeton en mémoire) → 429. Déverrouillage admin. Tout échec/verrouillage audité (`AUTH_LOGIN_FAIL`, `AUTH_LOCKED`).
- Premier démarrage (ENF-06) : aucun compte, aucun mot de passe par défaut. Un **jeton d'installation** (128 bits, base32) est généré, écrit dans `data/setup-token.txt` (ACL restreinte) et affiché par l'installateur / la console ; il est exigé si la requête `/setup` ne vient pas de la boucle locale (empêche un autre poste du LAN de « prendre » l'installation). Usage unique, détruit après succès. `/setup` renvoie 409 dès qu'un utilisateur existe.
- Récupération : `gestion-stock reset-admin <id>` en local sur le serveur (droits système requis) ; pas de « mot de passe oublié » réseau.

### 5.3 Sessions (pas de JWT)
- Jeton 256 bits (`randomBytes(32)`, base64url) ; seul son SHA-256 est stocké. Cookie `__Host-gs_sid` : `HttpOnly; Secure; SameSite=Strict; Path=/`, sans `Domain`, sans `Max-Age` (cookie de session navigateur).
- Expiration : inactivité 30 min (réglable 5–240, EF-97) et absolue 12 h, vérifiées côté serveur ; avertissement UI 2 min avant (WCAG 2.2.1) avec « Rester connecté ».
- Régénération à la connexion (anti-fixation) et au changement de mot de passe ; révocation de toutes les sessions d'un compte lors de : reset, changement de rôle, désactivation, anonymisation, restauration. Max 10 sessions par compte (la plus ancienne est révoquée). Purge horaire des sessions expirées.

### 5.4 CSRF et origine
- `SameSite=Strict` + **jeton synchronisé** par session (`X-CSRF-Token`, comparaison temps constant) + **contrôle `Origin`** (ou `Referer` à défaut) égal à l'origine servie, pour toute méthode non sûre, y compris `/auth/login` et `/setup` (contrôle `Origin` seul). JSON obligatoire (un formulaire HTML cross-site ne peut pas l'émettre sans pré-vol CORS, toujours refusé). Aucune route GET ne modifie l'état, à une exception documentée près (RT-03) : la « lecture tracée » (`tracedRead: true` dans le contrat : export, téléchargement de sauvegarde, vérification d'audit, contrôle d'intégrité), dont la seule écriture est une entrée du journal d'audit — aucune donnée métier modifiée, requête non déclenchable en cross-site (`SameSite=Strict`), vérifié par `server/test/security/get-routes-state.test.ts`.

### 5.5 Contrôle d'accès
- Table unique `shared/contracts/routes.ts` : chaque route déclare `access`. `register-route.ts` refuse de démarrer si une route n'a pas d'`access` (refus par défaut). Hook `preHandler` : session valide → compte actif → rôle → `must_change_password`.
- Règles objet dans les services, jamais dans l'UI : annulation (auteur < 24 h ou admin), annulation d'inventaire (auteur ou admin), dernier admin non rétrogradable, pas d'auto-anonymisation. Identifiants numériques non devinables non requis (toutes les données sont partagées au sein du cabinet), mais chaque accès objet vérifie existence + droits.
- 403 sur route admin → audit `ACCESS_DENIED` (limité à 1/min/utilisateur/route).

### 5.6 Validation, injection, sortie
- zod `.strict()` sur corps, paramètres et query (clés inconnues refusées), bornes de longueur et d'entiers, dates `YYYY-MM-DD` réelles, refus des caractères de contrôle (sauf `\x1D` dans `raw` de `/scan/resolve`), normalisation NFC. Notes ≤ 140 caractères avec bandeau « Ne saisissez aucune information sur un patient » (EF-92).
- SQL : exclusivement des requêtes préparées à paramètres `?`/`:nom` ; tri/filtre via listes blanches ; interdiction lint de la concaténation dans `prepare()` (règle ESLint maison `no-sql-concat`).
- XSS : rendu React uniquement ; `dangerouslySetInnerHTML`, `eval`, `new Function`, `innerHTML` interdits (lint) ; Trusted Types imposés par CSP. E-mail HTML généré avec échappement systématique + alternative texte ; CR/LF retirés des en-têtes (sujet, adresses validées zod `email()`).
- **Injection de formules** : CSV — toute cellule texte commençant par `= + - @ \t \r` ou leurs variantes pleine chasse (`＝＋－＠`) est préfixée par `'` ; nombres émis comme nombres. xlsx — chaînes en `inlineStr`, jamais d'élément `<f>` ; aucune macro ; feuilles protégées non requises. PDF — texte uniquement, pas de liens ni JavaScript. Export CSV : UTF-8 avec BOM, séparateur `;`, guillemets RFC 4180.
- Limites : corps JSON 64 Kio ; import 2 Mio / 5 000 lignes / 30 colonnes / 500 car. par cellule ; restauration 500 Mio (flux vers disque, plafond), décompression plafonnée à 2 Gio et ratio ≤ 50 ; `pageSize` ≤ 200 ; exports ≤ 50 000 lignes ; délais : `requestTimeout` 30 s (5 min pour restauration), `connectionTimeout` 10 s ; 300 requêtes/min/IP globales, exports 10/min/utilisateur.

### 5.7 En-têtes HTTP (toutes réponses)
```
Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self';
  img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; media-src 'self' blob:;
  manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none';
  require-trusted-types-for 'script'; trusted-types gs-sw; upgrade-insecure-requests
Strict-Transport-Security: max-age=31536000
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(self), microphone=(), geolocation=(), usb=(), payment=()
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Cache-Control: no-store            (API ; assets fingerprintés : public, max-age=31536000, immutable)
```
`/sw.js` et `/manifest.webmanifest` : `Cache-Control: no-cache`, même CSP. Pas d'en-tête `Server`/`X-Powered-By`. Aucun style ni script en ligne (build Vite vérifié en CI par un test qui charge chaque page avec la CSP).

### 5.8 Réseau
- **Garde d'hôte** : `Host` doit appartenir aux noms du certificat (nom du PC, `nom.local`, IP LAN, `localhost`) sinon 421 (anti DNS-rebinding).
- **Garde d'IP** : seules les sources loopback, RFC 1918, 169.254/16, fc00::/7, fe80::/10 sont servies ; sinon 403. Au démarrage, si une interface a une adresse publique ou si `--allow-public` est passé : bandeau rouge permanent admin + audit (ENF-08). Le pare-feu Windows est ouvert pour le profil **Privé** uniquement.

### 5.9 HTTPS sur le LAN — décision
**HTTPS obligatoire pour les postes distants ; HTTP uniquement sur `localhost`.** Justification : la caméra (`getUserMedia`) exige un contexte sécurisé, et les cookies de session ne doivent jamais circuler en clair sur un Wi-Fi de cabinet.
- Au 1er démarrage : génération d'une **CA locale** ECDSA P-256 (validité 10 ans) avec extension critique **NameConstraints** (permis : nom du PC, `.local`, `localhost`, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.0/8) — si la clé CA fuit, elle ne peut pas servir à usurper un site Internet. Clé CA chiffrée dans `secrets`.
- Certificat serveur ECDSA P-256 signé par la CA (397 jours), SAN = nom d'hôte, `nom.local`, `localhost`, toutes les IPv4/IPv6 LAN, 127.0.0.1. Régénéré automatiquement si les adresses changent ou à J-30 (job `cert-check`) — sans réinstaller la CA sur les postes.
- Port HTTPS 8443 (configurable). Port HTTP 8080 : uniquement redirection 308 vers HTTPS et page « Installer le certificat » (`/ca.crt` + empreinte SHA-256 à comparer avec celle affichée dans l'écran Système). Option avancée : fournir son propre certificat (`--tls-cert/--tls-key`).
- Guide pas-à-pas (Windows/macOS/Android/iPadOS) avec captures ; Firefox Windows utilise le magasin système (`security.enterprise_roots.enabled`).

### 5.10 Secrets au repos
- `data/keys/master.key` : 32 octets aléatoires, créé au 1er démarrage, droits 0600 / ACL (compte de service + Administrateurs). Sous-clés HKDF-SHA256 : `smtp`, `audit-hmac`, `tls-ca`, `backup-wrap`.
- Mot de passe SMTP : AES-256-GCM, nonce aléatoire 96 bits, AAD = nom du secret ; déchiffré seulement au moment de l'envoi ; jamais renvoyé par l'API, jamais journalisé.
- Limite assumée et documentée : protège la base ou une sauvegarde copiée seule ; pas un attaquant ayant le contrôle du compte système du serveur.

### 5.11 Journal d'audit immuable
- `audit.record(tx, actor, event)` appelé **dans la même transaction** que l'action (pas d'action sans trace, pas de trace sans action). Chaîne HMAC : `hmac = HMAC(audit-key, prev_hmac || canonicalJSON({id,ts,user_id,action,entity_type,entity_id,ip,data_json}))`, calculée sous `BEGIN IMMEDIATE` (sérialisée).
- Triggers anti-UPDATE/DELETE ; purge de rétention (3 ans, décision client) uniquement par `POST /audit/purge` qui insère `cutoff` dans `_audit_purge` dans la même transaction, supprime le préfixe ancien, vide `_audit_purge` et écrit une entrée `AUDIT_PURGED {upToId, lastPurgedHmac}` servant d'ancre de vérification.
- `GET /audit/verify` recalcule la chaîne ; vérification aussi chaque nuit et avant chaque sauvegarde ; rupture → alerte critique admin. Le dernier HMAC figure dans l'écran Système et dans le récap e-mail (ancrage externe).
- Contenu : avant/après des modifications (champs changés), jamais de mot de passe, jeton, code de récupération ou valeur de secret (`{smtpPasswordChanged:true}`). Données personnelles réduites à `user_id` (l'anonymisation d'un compte suffit, RGPD). Échec de connexion : identifiant tenté tronqué à 64 caractères.
- Actions : `SETUP_DONE, AUTH_LOGIN_OK, AUTH_LOGIN_FAIL, AUTH_LOCKED, AUTH_LOGOUT, AUTH_PASSWORD_CHANGED, USER_CREATED, USER_UPDATED, USER_PASSWORD_RESET, USER_UNLOCKED, USER_ANONYMIZED, CATEGORY_*, PRODUCT_CREATED, PRODUCT_UPDATED, PRODUCT_ARCHIVED, BARCODE_ADDED, BARCODE_REMOVED, LOCATION_*, KIT_ITEMS_UPDATED, KIT_CHECK_DONE, STOCK_OPERATION (opération + ids mouvements), MOVEMENT_CANCELLED, INVENTORY_STARTED/VALIDATED/CANCELLED, SETTINGS_UPDATED, EMAIL_SETTINGS_UPDATED, EMAIL_SENT, EMAIL_FAILED, EXPORT_DONE, IMPORT_DONE, BACKUP_CREATED, BACKUP_DOWNLOADED, BACKUP_RESTORED, BACKUP_FAILED, RECOVERY_CODE_ROTATED, AUDIT_VERIFIED, AUDIT_PURGED, ACCESS_DENIED, INTEGRITY_MISMATCH, SYSTEM_STARTED, MIGRATION_APPLIED, CERT_RENEWED, PUBLIC_EXPOSURE_WARNING`.

### 5.12 Sauvegarde chiffrée / restauration (ENF-30 à 35)
- **Toujours chiffrée** (choix plus strict que ENF-11 : la sauvegarde contient les hachages et le secret SMTP). Schéma à clé publique pour permettre les sauvegardes automatiques sans secret stocké :
  - à l'assistant, génération d'une paire X25519 ; la clé privée est chiffrée par une clé dérivée (scrypt) d'un **code de récupération** de 25 caractères base32 (`XXXXX-XXXXX-XXXXX-XXXXX-XXXXX`, 125 bits), affiché une seule fois et imprimable (« Fiche de secours » PDF). Le serveur ne conserve que la clé publique et la clé privée enveloppée.
  - fichier `.gsbak` : en-tête (magic `GSBAK1`, version, date, version appli, clé publique éphémère, clé privée enveloppée) + charge AES-256-GCM (clé = HKDF(ECDH(éphémère, publique))) contenant : `manifest.json`, base (`VACUUM INTO`), `master.key`. Restaurable sur un nouveau PC avec le seul code.
- Automatique quotidienne (défaut 02:30) dans `data/backups` + copie vers `externalDir` (chemin absolu normalisé existant, sans lien symbolique — `realpath` identique —, hors dossiers système, ni dans ni au-dessus du répertoire appli, vérifié inscriptible, revérifié à chaque copie ; tout refus audité `BACKUP_FAILED` ; RT-04 ; noms générés par le serveur uniquement ; rotation `keep` ne supprime que les fichiers au motif `gs-*.gsbak`). Rappel si aucune copie externe > 7 jours (ENF-33).
- Restauration : téléversement en flux vers `data/tmp/<aléatoire>` → déchiffrement (GCM authentifie) → limites de décompression → ouverture en lecture seule → `integrity_check`, `application_id`, version de schéma ≤ courante, vérification chaîne d'audit → **sauvegarde préalable de l'état courant** → fermeture de la connexion, remplacement atomique (`rename`), réouverture, migrations, révocation des sessions, audit `BACKUP_RESTORED`. Fichiers staging supprimés après 1 h.

### 5.13 Cache hors ligne du navigateur (EF-102/103)
- Contenu minimal (instantané §7.1) : **ni** mot de passe, jeton, CSRF, audit, utilisateurs (sauf le nom affiché de l'utilisateur courant), réglages e-mail/sauvegarde, notes libres ni secrets. Le cookie de session reste `HttpOnly` et n'est jamais copié.
- IndexedDB `gs-offline` (store `vault`, v2 ; les stores en clair `snapshot`/`meta` de la v1 sont supprimés à la mise à niveau) lié à `userId`. **Chiffré au repos (RT2-01)** : l'enregistrement ne contient en clair que `{userId, username, salt, iterations, iv, etag, date}` ; l'instantané (et le nom affiché) est dans `ciphertext`, AES-GCM 256 avec une clé **non extractible** dérivée du mot de passe par PBKDF2-SHA256 (600 000 itérations, sel aléatoire de 16 octets par utilisateur et par poste) ; l'AAD lie le chiffré aux métadonnées en clair (date et ETag compris). WebCrypto uniquement, aucune dépendance.
- Clé en mémoire uniquement, jamais stockée (ni le mot de passe) : dérivée à la **connexion** (écran de connexion), re-dérivée au déverrouillage hors ligne. Session restaurée après rechargement sans saisie du mot de passe → pas de clé : le cache chiffré existant est conservé mais **n'est pas mis à jour** jusqu'à la prochaine connexion (ou au prochain déverrouillage) ; choix le plus simple et robuste (pas de clé persistée, pas de demande de mot de passe en ligne).
- Serveur injoignable à l'ouverture → écran « Déverrouiller la consultation hors ligne » (identifiant du dernier utilisateur pré-rempli) : le mot de passe est vérifié **par la réussite du déchiffrement** (aucun hash séparé) ; délai croissant après 3 échecs (5 s → 5 min, compteur `localStorage`), cache effacé après 10 échecs ; puis lecture seule comme avant. Session en ligne sans clé qui perd le serveur → bandeau avec bouton « Déverrouiller ».
- Effacement complet à la **déconnexion explicite**, au **changement d'utilisateur**, à la `401` de **révocation**, si l'admin désactive la consultation hors ligne (`offlineEnabled`), et après 7 jours. À l'**expiration par inactivité**, la clé est oubliée : le cache reste, chiffré (mot de passe requis). Changement de mot de passe → ré-chiffrement avec une clé issue du nouveau mot de passe (nouveau sel).
- Risque résiduel : une copie du cache permet une attaque hors ligne par dictionnaire, ralentie par PBKDF2 (le délai côté client n'est qu'une protection d'ergonomie) ; la robustesse du mot de passe (≥ 12 caractères) reste la vraie barrière. Mot de passe réinitialisé par l'admin : l'ancien cache d'un autre poste reste déchiffrable avec l'ancien mot de passe jusqu'à sa révocation/péremption (7 jours au plus).
- Le service worker ne met en cache que l'enveloppe applicative (fichiers fingerprintés de la même origine) ; **aucune réponse `/api/` n'est mise en cache par le SW** ; aucune écriture n'est mise en file côté client (pas d'écriture hors ligne en V1) : en mode hors ligne, tous les boutons d'action sont désactivés avec explication.

### 5.14 Chaîne d'approvisionnement et journalisation technique
- `npm ci --ignore-scripts`, versions exactes, lockfile vérifié ; `npm audit --omit=dev --audit-level=moderate` bloquant en CI ; Dependabot ; SBOM CycloneDX (`npm sbom`) publié ; vérification des licences compatibles AGPL ; builds reproductibles depuis CI, `SHA256SUMS` signé (minisign), signature Authenticode via SignPath Foundation (OSS) visée.
- pino JSON vers `data/logs/app-YYYY-MM-DD.log`, rotation quotidienne, 30 jours ; `redact` : `req.headers.cookie`, `x-csrf-token`, `authorization`, `*.password`, `*.newPassword`, `*.recoveryCode`, `*.setupToken` ; pas de journalisation des corps.

## 6. Moteur d'alertes

- **Calcul pur** `shared/domain/alert-rules.ts` : `computeAlerts(snapshot, today, settings): DesiredAlert[]` — `snapshot` = produits actifs, lots avec quantité > 0 par emplacement, trousses (contenu attendu, dernier contrôle). Règles exactement celles de `01-besoins.md §5.1` : `Q` = stock des lots non périmés ; `RUPTURE` si `Q=0` et (`low_threshold>0` ou `had_stock=1`) et non échantillon ; `STOCK_BAS` si `0<Q≤low_threshold` ; `PERIME` si `expiry_date < today` ; `PEREMPTION_PROCHE` avec le plus petit palier `p` tel que `expiry_date ≤ today+p` ; `CONTROLE_TROUSSE_RETARD` ; `TROUSSE_INCOMPLETE` (présent < cible ou lot périmé dans la trousse).
- Gravité des paliers (triés croissants) : plus petit → `critical`, suivant → `warning`, autres → `info` (défaut 7/30/90 → critical/warning/info). `today` = date locale du fuseau du cabinet (`Intl.DateTimeFormat`), jamais la date UTC.
- Clés de déduplication : `RUPTURE|product:{id}`, `STOCK_BAS|product:{id}`, `PEREMPTION_PROCHE|lot:{id}`, `PERIME|lot:{id}`, `CONTROLE_TROUSSE_RETARD|location:{id}`, `TROUSSE_INCOMPLETE|location:{id}` (emplacements concernés dans `details_json`).
- **Réconciliation** `alerts.reconcile(tx, desired, scope)` : clé absente en base → INSERT ACTIVE ; présente avec palier/gravité plus grave → UPDATE `tier_days, severity, last_changed_at` (aggravation) ; moins grave (ex. seuil modifié) → UPDATE sans toucher `last_changed_at` ; identique → `last_detected_at` ; active hors `desired` dans le périmètre → `RESOLUE`. Passage PEREMPTION_PROCHE → PERIME = résolution + création (compte comme aggravation). Réapparition = nouvelle ligne.
- **Déclencheurs** : (1) dans la transaction de chaque opération de stock, recalcul ciblé `onStockChanged(tx, productIds)` (produits + trousses les contenant) ; (2) modification de produit, paliers, trousses → recalcul ciblé ou complet ; (3) au démarrage ; (4) job `daily-recompute` à 00:05 locale.
- **Planificateur** `jobs/scheduler.ts` : `setInterval` 60 s, `tick(now)` ; chaque job a une heure locale et une `run_key` (date locale) ; `INSERT` dans `job_runs` (PK) garantit une exécution par jour ; rattrapage au démarrage si l'heure est passée (PC éteint la nuit). Pas de cron système.
- **Récap e-mail** (`email-digest`, défaut 07:30, uniquement si activé + SMTP + ≥ 1 destinataire) : sélection = alertes ACTIVE avec `last_changed_at > dernier envoi réussi` ; si vide et lundi → rappel des critiques actives ; si vide → `IGNORE`, aucun paquet SMTP (EF-73). Contenu §5.4 des besoins (≤ 50 lignes, sujet `[Cabinet] Stock : X alerte(s) dont Y critique(s)`, lien URL LAN, dernier HMAC d'audit). Le job **ne fait que mettre en file** (`email_outbox`, statut `EN_ATTENTE`) ; un récap plus récent passe l'ancien encore en attente à `REMPLACE` (il couvre les mêmes changements : pas de rafale au retour du réseau).
- **Envoi** (`email-outbox`, à chaque tick) : messages dus (`next_attempt_at ≤ now`) ; succès → `ENVOYE`, `last_notified_at` des alertes incluses, audit `EMAIL_SENT` ; échec (pas d'Internet, SMTP injoignable) → backoff 15 min, 30 min, 1 h puis toutes les heures (respecte « 3 tentatives à 15 min » du §5.4 puis prolonge jusqu'au retour de la connexion, EF-101), abandon `ABANDONNE` après 7 jours ; erreur nettoyée visible dans Paramètres + audit `EMAIL_FAILED` (1 entrée par jour au plus) ; jamais bloquant pour l'appli. Connexion SMTP : TLS implicite ou STARTTLS obligatoire (`requireTLS`), vérification du certificat activée (option « certificat non vérifié » interdite), délai 20 s.

## 7. Design system et UX

Principes (ENF-20 à 25, WCAG 2.2 AA / RGAA 4.1) :
- Police **Atkinson Hyperlegible** auto-hébergée ; taille de base 18 px (jamais < 16 px) ; interligne 1,5 ; zoom 200 % et reflow 320 px sans perte.
- Cibles : actions principales ≥ 48×48 px (gros boutons du tableau de bord ≥ 96 px de haut), toutes les autres ≥ 44×44 px (au-delà de 2.5.8).
- **États toujours = couleur + icône + texte** : OK (vert `#166534`, ✓ « En stock »), Stock bas (orange `#9A3412`, ▲ « Stock bas »), Péremption proche (ambre `#854D0E`, horloge « Périme dans 6 j »), Rupture / Périmé / Critique (rouge `#B91C1C`, ✕ octogone « Rupture » / « Périmé »), Chaîne du froid (flocon + « Froid »), Stupéfiant (bandeau texte). Contraste texte ≥ 4,5:1, composants ≥ 3:1, vérifiés par test automatisé des jetons (clair et sombre). PDF lisible en noir et blanc (libellés textuels).
- Jetons CSS (`design/tokens.css`) : couleurs sémantiques, espacements 4/8/12/16/24/32, rayons 8, focus 3 px contrasté non masqué (2.4.11). Mode sombre : `prefers-color-scheme` + bascule mémorisée localement.
- Responsive : ≥ 1200 px barre latérale ; 768–1199 px (tablette) navigation repliable, champs pleine largeur ; < 768 px tableaux rendus en cartes.
- Interaction : une action principale par écran ; verbes explicites (« Sortir 3 boîtes ») ; confirmation pour l'irréversible ; annulation proposée (EF-37) ; messages d'erreur reliés aux champs (`aria-describedby`), en langage simple, disant quoi faire ; notifications `role="status"`/`aria-live` ; retour de scan sonore + visuel ≥ 2 s (désactivable) ; dernier emplacement choisi réutilisé (3.3.7) ; aide au même endroit partout (3.2.6) ; aucun glisser-déposer obligatoire (2.5.7) ; lien d'évitement ; ordre de focus logique ; libellés `<label>` visibles.
- Scan : `ScanField` autofocus sur les écrans Entrée/Sortie/Inventaire/Trousse ; détection douchette = frappe rapide (< 35 ms entre caractères) terminée par Entrée, captée même hors champ (écouteur global, ignoré si un autre champ texte a le focus) ; `CameraScanner` charge zxing-wasm à la demande, `facingMode: environment`, cadre de visée, message clair et repli saisie si contexte non sécurisé ou refus d'accès.
- Parseur `shared/barcode` (pur, testé) : retire préfixes `]d2`, `]C1`, `]Q3` ; accepte FNC1/GS (`\x1D`), forme lisible `(01)…(17)…(10)…` ; AI 01 (14, clé vérifiée), 17 (AAMMJJ, JJ=00 → dernier jour du mois, siècle selon règle GS1 −49/+50 ans), 10 (≤ 20, variable), 21 (≤ 20, conservé non affiché), 11, 30 ignorés proprement ; si GS perdu par la douchette : AI fixes d'abord, champ variable jusqu'à la fin, et `warnings:['AMBIGUOUS_GS1']` → confirmation visuelle obligatoire. EAN-13/EAN-8/UPC-A : clé vérifiée, normalisés en GTIN-14 (EF-24). Échec → `INVALID_BARCODE` (EF-25).

### 7.1 Mode hors ligne (PWA, EF-102)
- `manifest.webmanifest` + `/sw.js` (TypeScript compilé par Vite, ~150 lignes, sans Workbox) : pré-cache de l'enveloppe (HTML, JS, CSS, polices, icônes ; WASM zxing exclu) versionnée par empreinte de build ; stratégie « réseau d'abord, cache en secours » pour la navigation, « cache d'abord » pour les assets fingerprintés ; ancien cache supprimé à l'activation. Le SW exige HTTPS de confiance (CA locale installée, §5.9) ou `localhost`.
- Instantané `GET /offline/snapshot` : `{schemaVersion, instanceId, generatedAt, cabinetName, timezone, expiryTiers, kitDefaults, products:[{id,name,categoryName,stockUnit,lowThreshold,targetQty,tracksLot,expiryRequired,coldChain,narcotic,sample,hadStock}], barcodes:[{productId,normalized}], locations:[{id,name,type,checkPeriodDays,lastCheckAt}], lots:[{id,productId,lotNumber,expiryDate}], stockLines:[{lotId,locationId,quantity}], kitItems:[{locationId,productId,targetQty}]}` (produits non archivés, lignes de quantité > 0 ; ~2 Mo pour 20 000 lots). Validé par un schéma zod partagé avant stockage.
- Rafraîchissement par `web/src/offline/sync.ts` : à la connexion, après chaque écriture réussie, toutes les 5 min et au retour de visibilité de l'onglet (`ETag` → 304 la plupart du temps).
- Détection : échec réseau / délai 5 s d'un appel API ou `navigator.onLine=false` → bascule en mode hors ligne ; sondage `/health` toutes les 30 s pour revenir en ligne (rechargement des données, bandeau retiré).
- Affichage hors ligne : bandeau permanent `role="status"` « Hors ligne — données du JJ/MM HH:MM » (icône + texte, contraste AA) ; écrans disponibles en lecture : tableau de bord, produits, fiche produit, lots/péremptions, alertes, trousses (état), recherche et scan douchette (lookup local par GTIN normalisé). **Alertes recalculées localement** avec la même fonction pure `computeAlerts(snapshot, todayLocal(timezone), settings)` à la date du jour du poste (lots devenus périmés depuis l'instantané inclus) ; mention « calculées sur ce poste ».

### 7.2 Écrans

Écrans (routes SPA) : `/installation` (assistant 4 étapes : admin, cabinet + fuseau, emplacements, code de récupération + test alertes) · `/connexion` · `/mot-de-passe` · `/` tableau de bord (§7.1 besoins) · `/entree` · `/sortie` · `/transfert` · `/scanner` (scan → choix Entrée/Sortie/Fiche) · `/produits`, `/produits/:id`, `/produits/nouveau` · `/lots` (péremptions) · `/alertes` · `/inventaires`, `/inventaires/:id` (comptage, écarts, validation) · `/trousses`, `/trousses/:id/controle` · `/a-commander` · `/mouvements` · `/exports` · `/compte` · `/aide` · admin : `/admin/utilisateurs`, `/admin/categories`, `/admin/emplacements`, `/admin/import`, `/admin/parametres`, `/admin/email`, `/admin/sauvegardes`, `/admin/audit`, `/admin/systeme` (URL d'accès, empreinte CA, intégrité). Tous les textes dans `i18n/fr.ts` ; dates JJ/MM/AAAA, virgule décimale.

## 8. Stratégie de tests

| Niveau | Outil | Contenu minimal | Seuil |
|---|---|---|---|
| Unitaires purs | Vitest | `barcode/*` (≥ 20 codes réels/générés, EF-22, cas `01034009123456761726063010AB12`), FEFO (6 scénarios EF-36 + périmés exclus), `alert-rules` (chaque règle et chaque palier, DST, fuseau, J=péremption), conditionnement, suggestions de commande, `sanitize` CSV, CSP/headers, parseur CSV import | couverture ≥ 90 % `shared/` |
| Base | Vitest + SQLite temp | triggers : stock négatif refusé, écriture directe `stock_lines` refusée, immutabilité movements/audit, annulation invalide, unicités, chaîne d'audit et détection d'altération (modification du fichier hors appli) | 100 % des triggers |
| Intégration API | Vitest + `app.inject()` (`test/helpers/test-app.ts` : base temporaire, horloge injectable, SMTP factice en mémoire) | chaque route : succès, validation (400), conflit (409), idempotence `operationId`, concurrence (2 sorties simultanées sur dernier article) | couverture ≥ 80 % `server/` |
| Sécurité automatisée | Vitest | **matrice d'autorisation générée depuis `routes.ts`** (anonyme / user / admin / compte désactivé / must_change → code attendu) ; IDOR (annuler le mouvement d'un autre > 24 h) ; CSRF (sans jeton, mauvais jeton, mauvaise `Origin`, `text/plain` → 403/415) ; fixation et attributs du cookie ; verrouillage après 5 échecs, 429 par IP, temps constant ; injection SQL (charges dans `q`, `sort`, champs) ; XSS stockée (nom produit `<img onerror>` restitué littéralement en API, PDF, xlsx, e-mail) ; injection de formules (export de `=HYPERLINK(...)`) ; traversée de chemin (`/backups/..%2f`) ; corps surdimensionnés 413 ; bombe de décompression et sauvegarde altérée à la restauration ; `Host` étranger 421 ; IP publique 403 ; absence de secrets dans logs/audit (grep des fixtures) | bloquant CI |
| E2E | Playwright (Chromium, Firefox, WebKit ; tablette 1024×768) | parcours : installation → connexion → entrée par douchette simulée (frappes rapides) → sortie FEFO → inventaire → contrôle trousse → export ; webcam via `--use-fake-device-for-media-stream` + `.y4m` DataMatrix ; session expirée ; CSP sans violation (écoute `securitypolicyviolation`) | parcours critiques verts |
| Hors ligne | Playwright (`context.setOffline`, arrêt du serveur, horloge avancée `page.clock`) | serveur coupé → rechargement : données + bandeau daté visibles, boutons d'écriture désactivés ; lot devenant périmé après avancée de l'horloge → alerte « Périmé » locale ; déconnexion → IndexedDB et caches vides ; autre utilisateur → ancien instantané effacé ; aucune réponse `/api/` dans Cache Storage ; Internet coupé (pare-feu CI) + SMTP injoignable → mail en file puis envoyé au rétablissement | bloquant |
| Multi-OS | CI matricielle Windows / macOS x64 / macOS arm64 / Linux | tests d'intégration complets + test fumée du paquet installé (service démarré, `/health`, HTTPS, redémarrage simulé) ; recette manuelle d'installation sur chaque OS (EF-100) | bloquant pour release |
| Accessibilité | `@axe-core/playwright` + revue manuelle clavier/NVDA | 0 violation axe « serious/critical » sur chaque écran, clair et sombre, zoom 200 % | bloquant |
| Dépendances / statique | `npm audit`, ESLint (règles sécurité maison), `tsc --noEmit`, OSV-Scanner, ZAP baseline (CI hebdo sur instance Docker) | — | bloquant (sauf ZAP : rapport) |
| Performance | script Vitest bench | 5 000 produits / 500 000 mouvements : recherche < 500 ms, mouvement < 300 ms, export 1 000 lignes < 10 s | non bloquant, suivi |

Avant la campagne red team : gel fonctionnel, matrice ASVS L2 remplie (exigence → preuve/test), compte de test par rôle, instance Docker de référence.

## 9. Lots de travail (développement parallèle par sous-agents)

### 9.1 Contrats d'interface (livrés par WP0, gelés ensuite ; modification = PR dédiée relue)
```ts
// shared/src/contracts/routes.ts
export type Access = 'public' | 'auth' | 'admin';
export interface RouteDef<B, Q, R> { method: 'GET'|'POST'|'PUT'|'PATCH'|'DELETE'; path: string;
  access: Access; remote?: boolean /* défaut false, §10.5 */; body?: ZodType<B>; query?: ZodType<Q>; response: ZodType<R>; rateLimit?: 'login'|'export' }
export const routes = { createExit: { method:'POST', path:'/api/v1/movements/exits', access:'auth',
  body: ExitInput, response: OperationResult }, /* … toutes les routes du §4.2 … */ } as const;

// server : enregistrement et contexte
registerRoute(app, routes.createExit, (ctx: { actor: Actor; body; query; params; ip }) => R);
interface Actor { userId: number; role: 'admin'|'user'; sessionId: string }
withTx<T>(fn: (tx: Tx) => T): T;                         // BEGIN IMMEDIATE, synchrone
audit.record(tx, actor | null, e: { action: AuditAction; entityType?; entityId?; data?; ip? }): void;
alerts.onStockChanged(tx, productIds: number[]): void;   // stub no-op livré par WP0
class AppError { constructor(code: ErrorCode, status: number, details?: object) }
// web : client typé
api.call<'createExit'>('createExit', body): Promise<OperationResult>  // gère CSRF, 401→/connexion, erreurs
```

### 9.2 Lots

| Lot | Contenu | Dépend de | Livrables / critère de fin |
|---|---|---|---|
| **WP0 Socle** (séquentiel, en premier) | monorepo, TS, ESLint (règles sécurité), CI ; `shared/contracts` + tous les schémas zod du §4 ; `db/connection`, `tx`, `migrate`, `0001/0002` complets ; `crypto/keystore`, `aead`, `tokens` ; `audit.record` + chaîne HMAC ; `register-route` + refus par défaut ; format d'erreur ; `test-app` helper ; stubs `alerts` | — | `npm test` vert ; schéma §3 appliqué ; tests triggers |
| **WP1 Auth & HTTP** | `password.ts` (scrypt), sessions, login/logout/me/password, setup + jeton, utilisateurs, verrouillage, limiteur, CSRF/Origin, en-têtes/CSP, gardes hôte/IP, limites de corps, CLI `reset-admin`, `print-setup-token` | WP0 | tests sécurité §8 (auth, CSRF, matrice) |
| **WP2 Catalogue** | catégories, produits (recherche sans accents, version), codes-barres, emplacements, contenu trousses, `/scan/resolve` (côté serveur) | WP0, WP5-parseur (interface `parseBarcode(raw)` figée dans WP0) | routes §4.2 catalogue + tests |
| **WP3 Stock** | entrées (multi-lignes, conditionnement, avertissement froid EF-65), FEFO (`shared/domain/fefo.ts`), sorties, transferts, régularisations, annulation, historique, inventaires, contrôles trousse, suggestions de commande | WP0 (+ données WP2 via SQL de fixtures, pas via son code) | 6 scénarios FEFO, concurrence, idempotence |
| **WP4 Alertes & e-mail** | `alert-rules` pur (réutilisé hors ligne par WP12 : aucune dépendance serveur), `reconcile`, `onStockChanged` réel, scheduler + `job_runs`, file `email_outbox` + envoi/backoff (nodemailer), réglages e-mail + test, chiffrement SMTP | WP0 | chaque règle §5.1 testée ; aucun envoi si désactivé |
| **WP5 Codes-barres** | `shared/barcode` (GTIN, GS1, normalisation) ; `web/scan` (douchette, caméra zxing-wasm, retour sonore) | WP0 | jeu de 20+ codes ; E2E caméra simulée (avec WP8) |
| **WP6 Exports/imports** | `export/csv`, `xlsx` (OOXML + fflate), `pdf` (pdfkit, en-tête/pied EF-83, mention stupéfiants), définitions des rapports, import CSV produits (détection encodage, dry-run, jeton, transaction unique) | WP0 | fichiers ouverts par LibreOffice en CI (`soffice --headless --convert-to`) ; tests injection |
| **WP7 Sauvegarde & audit admin** | format `.gsbak`, X25519/HKDF/GCM, code de récupération + fiche PDF (avec WP6), sauvegarde manuelle/auto/externe/rotation, restauration complète, `/audit`, `/audit/verify`, purge, `/system/*`, intégrité | WP0 | restauration sur base vierge ; altération détectée ; RTO < 30 min documenté |
| **WP8 Front socle** | design system (jetons, composants §7, icônes SVG), layout responsive, routeur, client API typé, gestion session/expiration, assistant d'installation, connexion, mot de passe, compte, aide | WP0 | axe 0 violation sur composants (page catalogue de composants) |
| **WP9 Front métier** | tableau de bord, entrée, sortie, transfert, scanner, produits, lots, alertes, inventaires, trousses, à commander, mouvements, exports, écrans admin | WP8 ; API réelle de WP1–7 (ou faux client typé conforme à `routes.ts` en attendant) | parcours E2E §8 |
| **WP10 Distribution & TLS** | `tls/ca.ts` (NameConstraints), certificat serveur et renouvellement, redirection HTTP + page CA, SEA par cible (win-x64, darwin-x64, darwin-arm64, linux), `check-no-native.mjs`, installateur Windows (Inno Setup, WinSW, compte virtuel, ACL data, pare-feu profil Privé, affichage du jeton), `.pkg` macOS + LaunchDaemon + signature/notarisation, systemd, Dockerfile (distroless, non-root, rootfs lecture seule, volume `/data`), guides d'installation | WP0, WP1 (gardes) | installation par un non-technicien < 10 min sur Windows 11 vierge |
| **WP12 Hors ligne (PWA)** | manifest, `sw.ts`, `web/src/offline/` (sync, IndexedDB, détection, effacement, bandeau, lookup scan local), route `/offline/snapshot` + schéma zod, réglage `offlineEnabled` | WP0, WP4 (`alert-rules` pur), WP8 | tests « Hors ligne » §8 |
| **WP13 Accès distant** | `remote-sidecar` Go (tsnet, Funnel, protocole de contrôle, supervision), listener distant Node + politique `remote`, MFA TOTP + codes de secours, appairage QR, appareils, kill switch et mise en sommeil automatique, écrans Paramètres › Accès à distance / Mes appareils / Double authentification, mise en page téléphone (§10) | WP0, WP1, WP8, WP10 | tests §10.7 ; local intact avec sidecar tué |
| **WP11 QA & sécurité transverse** | suite E2E complète, a11y, perf, ZAP, matrice ASVS L2, modèle de menaces, préparation red team | WP1–WP10 | CI entièrement verte, matrice remplie |

Ordre : **WP0** → en parallèle **WP1, WP2, WP3, WP4, WP5, WP6, WP7, WP8, WP10** → **WP9**, **WP12** et **WP13** (dès WP8, avec faux client) → **WP11**. Règles de collaboration : chaque lot ne modifie que ses répertoires (`server/src/modules/<module>`, `web/src/features/<écran>`…) ; tout changement de `shared/contracts` ou de migration passe par une PR courte relue par le responsable WP0 ; une nouvelle migration = nouveau fichier numéroté (jamais d'édition de `0001`) ; aucune nouvelle dépendance sans ADR.

## 10. Accès à distance (EF-110 à EF-114)

### 10.1 Options comparées (embarquables dans l'installeur, navigateur seul côté appareil distant)

| Critère | A. `cloudflared` embarqué + Cloudflare Tunnel | B. Sidecar Go `tsnet` + **Tailscale Funnel** | C. Relais auto-hébergé (rathole/frp en passthrough SNI sur un VPS ; WireGuard) |
|---|---|---|---|
| Action unique de l'admin | Compte Cloudflare gratuit **+ nom de domaine** délégué à Cloudflare (changer les serveurs DNS chez le registrar) + création du tunnel ; variante « quick tunnel » sans compte mais URL aléatoire changeant à chaque redémarrage, réservée aux essais | Cliquer « Activer », se connecter une fois à Tailscale (compte gratuit via Google/Microsoft/Apple/GitHub) depuis le lien affiché, cliquer « Autoriser Funnel » | Louer un VPS, acheter un domaine, installer et maintenir le relais Linux, certificats |
| Coût | 0 € + domaine ≈ 10–15 €/an | 0 € (offre gratuite ; vérifier les conditions pour un usage professionnel, sinon offre payante pour 1 utilisateur) ; pas de domaine (`*.ts.net`) | VPS 4–6 €/mois + domaine |
| Confidentialité / tiers | **Cloudflare termine le TLS** : voit mots de passe, codes 2FA, données de stock → **contraire à EF-112** (bout en bout) | Relais Funnel = proxy TCP sur SNI : **TLS terminé sur le PC du cabinet** (certificat Let's Encrypt du nom `ts.net`, clé privée locale) ; Tailscale voit métadonnées (IP, volume, horaires), pas le contenu | Maîtrise totale (TLS de bout en bout en passthrough) |
| Exposition | Nom public ; protection additionnelle possible (Cloudflare Access) mais configuration supplémentaire | Nom public découvrable (journaux Certificate Transparency) ; surface réduite par l'appairage (§10.3) | Nom public ; VPS lui-même à durcir et patcher |
| Complexité / maintenance | Faible côté code (lancer `cloudflared --token`) ; élevée pour l'admin (DNS) ; binaire ~35 Mo par OS | Moyenne côté projet (sidecar Go ~400 lignes, build par OS, binaire ~30 Mo) ; **minimale pour l'admin** | Inacceptable pour un praticien non informaticien ; WireGuard exigerait une appli sur chaque appareil (contraire à EF-111) |
| Verdict | Écarté (EF-112, domaine) | **Retenu** | Écarté en V1 ; pourra être proposé par un intégrateur/association (interface `RemoteProvider`) |

**Recommandation : B.** Seule option qui satisfait simultanément « aucun outil ni domaine », « aucun port ouvert », « TLS de bout en bout » et « navigateur seul », avec un certificat publiquement reconnu (la caméra et le service worker fonctionnent sur téléphone sans installer la CA locale). Risques acceptés et documentés : dépendance à un fournisseur (disponibilité, limites de débit de Funnel, évolution des conditions), métadonnées visibles. Le code distant passe par une interface `RemoteProvider { start, stop, status }` pour pouvoir ajouter C plus tard.

### 10.2 Architecture

```
Téléphone ──HTTPS(SNI cabinet-x.tailnet.ts.net)──► relais Funnel (TCP chiffré) ──► gs-remote (sidecar Go, tsnet)
                                                                      TLS terminé ici │ HTTP sur 127.0.0.1 uniquement
                                                                                      ▼
                                         gestion-stock : listener DISTANT 127.0.0.1:8444 (channel='remote')
                                         listener LAN :8443 (channel='local') ── inchangé, indépendant
```
- `gs-remote` est un **processus séparé** lancé et supervisé par le serveur Node seulement si `remote.enabled=true` (redémarrage avec backoff 5 s → 5 min). Contrôle par JSON lignes sur stdin/stdout (`{"type":"status","state":"NEEDS_LOGIN","loginUrl":…}`, `{"type":"ready","url":"https://…ts.net"}`) : aucun port de contrôle. État tsnet dans `data/remote/` (ACL compte de service). Désactivation = arrêt du processus ; « Réinitialiser » = déconnexion du nœud et suppression de `data/remote/`.
- Le sidecar n'accepte que le port Funnel 443, transmet au listener distant en ajoutant `X-GS-Relay-Auth` (secret aléatoire 256 bits régénéré à chaque lancement, passé par variable d'environnement) et `X-GS-Client-IP`. Le listener distant refuse toute requête sans secret valide (403) et ne fait confiance à `X-GS-Client-IP` que dans ce cas.
- Deux instances Fastify construites par `buildApp({ channel })` partagent la base et les services ; `channel` est fixé par le listener, **jamais par un en-tête**. Panne, blocage ou suppression du sidecar : aucun effet sur le listener LAN, le planificateur ou la base (EF-114) ; un test le vérifie.
- Garde d'hôte distante : `Host` = nom `ts.net` annoncé par le sidecar uniquement ; garde d'IP privée (§5.8) non applicable sur ce listener (remplacée par §10.3–10.5).

### 10.3 Appairage des appareils (QR code)
- Possible seulement **depuis une session locale (LAN)** d'un utilisateur ayant activé sa 2FA : « Mes appareils › Ajouter un appareil » → le serveur crée un code d'appairage (128 bits, usage unique, 10 min, haché en base, lié à l'utilisateur) et affiche un QR code (`uqr`, SVG) de `https://<nom>.ts.net/appairer#<code>` (fragment : jamais envoyé dans une URL de requête ni journalisé).
- L'appareil distant ouvre le lien → la SPA poste le code (`POST /remote/pair`) → le serveur pose un cookie d'appareil `__Host-gs_dev` (jeton 256 bits, haché en base, `HttpOnly; Secure; SameSite=Strict`, `Max-Age` 180 jours) puis exige connexion du **même** utilisateur + 2FA. Nom de l'appareil saisi, empreinte (navigateur/OS).
- **Sans cookie d'appareil valide, le canal distant n'expose que** : les fichiers statiques, `GET /health`, la page et la route d'appairage. Toutes les autres routes → 401 `DEVICE_NOT_PAIRED`. Un attaquant Internet ne peut donc pas tenter de mots de passe sans un code d'appairage émis localement.
- Nouvel appareil → audit `REMOTE_DEVICE_PAIRED`, alerte dans l'appli pour l'admin et **e-mail immédiat** (file `email_outbox`, kind `SECURITY`) à l'utilisateur et aux destinataires admin (EF-113).
- Révocation en un clic (propriétaire ou admin) → sessions distantes de l'appareil révoquées ; réponse suivante 401 `DEVICE_REVOKED` → la SPA efface son cache hors ligne. Appareil inutilisé 90 jours → révoqué automatiquement.

### 10.4 Double authentification
- **TOTP** RFC 6238 (SHA-1, 6 chiffres, 30 s, fenêtre ±1, refus de réutilisation du même pas), secret 160 bits chiffré AES-GCM (clé `mfa` HKDF) ; QR `otpauth://` affiché à l'enrôlement, confirmé par un premier code ; 10 codes de secours à usage unique (hachés SHA-256, affichés une fois, imprimables). Enrôlement, désactivation et régénération **uniquement en local**, avec ré-saisie du mot de passe. Passkeys WebAuthn (RP ID = nom `ts.net`) en V1.1.
- Obligatoire pour toute session distante ; prérequis pour activer le module (admin) et pour appairer un appareil (utilisateur). Option locale `mfaRequiredLocal` (défaut : non ; recommandé pour les admins).
- Connexion distante : `POST /auth/login` → `{mfaRequired:true}` (session « partielle » 5 min, sans aucun droit) → `POST /auth/mfa {code|recoveryCode}` → session complète régénérée. 5 codes faux → session partielle détruite, compteur d'échecs du compte incrémenté.

### 10.5 Politique du canal distant
- Sessions distantes : inactivité 15 min, absolue 8 h, liées à l'appareil (`device_id`), 2FA à chaque nouvelle session.
- Droits : routes `auth` de lecture, mouvements, inventaire, trousses, alertes, exports autorisées. **Interdits à distance** (403 `LOCAL_ONLY`) : toutes les routes `admin` (utilisateurs, paramètres, e-mail, sauvegarde/restauration/téléchargement, audit, import, système), enrôlement/désactivation 2FA, création d'appairage, activation du module. Exceptions : `PUT /settings/remote {enabled:false}` (coupure d'urgence) et révocation d'un appareil. Chaque route déclare `remote: true|false` dans `routes.ts` (défaut `false` = refus) ; test de matrice dédié.
- Limitation renforcée (par IP client et par appareil) : appairage 5/10 min/IP et 30/h au total ; connexion 5/min, 20/h ; 2FA 5/session partielle ; global 120 req/min/appareil. **Mise en sommeil automatique** : > 20 échecs d'authentification ou > 30 appairages invalides par heure → canal distant fermé (état `LOCKDOWN`, sidecar arrêté), alerte critique + e-mail admin, réactivation manuelle en local.
- Journal : `REMOTE_ENABLED/DISABLED/RESET/LOCKDOWN`, `REMOTE_PAIRING_CREATED`, `REMOTE_DEVICE_PAIRED/REVOKED/EXPIRED`, `REMOTE_LOGIN_OK/FAIL`, `MFA_ENROLLED/DISABLED/RECOVERY_USED`, avec IP client et appareil. Écran « Connexions distantes » (admin, local).
- Hors ligne (PWA) sur appareil distant : origine distincte, même mécanisme §5.13 ; activé seulement si `remoteOfflineEnabled` (défaut **non** : risque de perte du téléphone) ; effacé à la révocation.
- CSP, en-têtes et CSRF identiques (§5.4–5.7) avec l'origine `ts.net` ; HSTS `max-age=31536000`.

### 10.6 Données, routes et UX
```sql
-- 0003_remote.sql
ALTER TABLE sessions ADD COLUMN channel TEXT NOT NULL DEFAULT 'local' CHECK (channel IN ('local','remote'));
ALTER TABLE sessions ADD COLUMN device_id INTEGER REFERENCES remote_devices(id);
ALTER TABLE sessions ADD COLUMN mfa_level TEXT NOT NULL DEFAULT 'none' CHECK (mfa_level IN ('none','partial','full'));
CREATE TABLE user_mfa (user_id INTEGER PRIMARY KEY REFERENCES users(id), key_id TEXT NOT NULL,
  nonce BLOB NOT NULL, ciphertext BLOB NOT NULL, tag BLOB NOT NULL,
  last_used_step INTEGER NOT NULL DEFAULT 0, enabled_at TEXT NOT NULL);
CREATE TABLE mfa_recovery_codes (user_id INTEGER NOT NULL REFERENCES users(id), code_hash TEXT NOT NULL,
  used_at TEXT, PRIMARY KEY (user_id, code_hash)) WITHOUT ROWID;
CREATE TABLE remote_devices (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60), token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT CHECK (user_agent IS NULL OR length(user_agent) <= 300),
  created_at TEXT NOT NULL, last_seen_at TEXT, last_ip TEXT, revoked_at TEXT, revoked_by INTEGER REFERENCES users(id));
CREATE TABLE remote_pairings (code_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, device_id INTEGER REFERENCES remote_devices(id)) WITHOUT ROWID;
```

| Méthode | Chemin | Accès | Canal | Résumé |
|---|---|---|---|---|
| GET / PUT | /settings/remote | admin | local (PUT `enabled:false` aussi distant) | `{enabled, remoteOfflineEnabled}` ; activer exige 2FA admin + mot de passe |
| GET | /remote/status | admin | local | `{state:'OFF'|'STARTING'|'NEEDS_LOGIN'|'NEEDS_FUNNEL'|'ACTIVE'|'ERROR'|'LOCKDOWN', loginUrl?, publicUrl?, lastError?}` |
| POST | /remote/reset · /remote/resume | admin | local | réinitialise le nœud / sort du `LOCKDOWN` |
| POST | /mfa/totp/setup · /mfa/totp/confirm | auth | local | `{password}` → `{otpauthUri}` ; `{code}` → `{recoveryCodes}` |
| DELETE | /mfa/totp | auth | local | `{password, code}` (admin : réinitialiser la 2FA d'un autre via `/users/:id/mfa-reset`, local) |
| POST | /auth/mfa | session partielle | tous | `{code}` ou `{recoveryCode}` → session complète |
| POST | /remote/pairings | auth + 2FA | local | `{deviceName}` → `{pairingUrl, expiresAt}` |
| POST | /remote/pair | public | distant | `{code}` → cookie d'appareil |
| GET | /remote/devices | auth (les siens ; admin : tous) | tous | liste |
| DELETE | /remote/devices/:id | propriétaire ou admin | tous | révocation |
| GET | /remote/connections | admin | local | journal filtré des connexions distantes |

UX : Paramètres › **Accès à distance** = assistant 3 étapes (« 1. Activer la double authentification » → « 2. Se connecter au service de tunnel » avec bouton ouvrant `loginUrl` et état rafraîchi → « 3. Prêt : adresse https://… ») avec rappel en clair des conséquences (« Le logiciel sera joignable depuis Internet par les appareils que vous appairez ») ; gros interrupteur « Couper l'accès à distance » toujours visible ; **Mes appareils** (QR d'appairage, liste, « Révoquer ») ; bandeau « Connexion à distance » sur l'appareil distant. Mise en page téléphone (< 600 px) : barre de navigation basse à 4 entrées (Accueil, Scanner, Stock, Alertes), boutons pleine largeur ≥ 48 px, scan caméra plein écran, PWA installable (`display: standalone`, icônes 192/512, maskable) ; tablette et PC inchangés (§7).

### 10.7 Tests spécifiques (bloquants)
Sans cookie d'appareil : toutes les routes sauf statiques/health/pair → 401 ; code d'appairage expiré, réutilisé, d'un autre utilisateur → refus ; requête au listener distant sans `X-GS-Relay-Auth` ou avec `Host` étranger → 403/421 ; matrice `remote` générée depuis `routes.ts` (toute route admin → 403 `LOCAL_ONLY`) ; 2FA : vecteurs RFC 6238, rejeu du même code refusé, fenêtre ±1, codes de secours à usage unique ; session partielle sans aucun droit ; seuils de limitation et passage en `LOCKDOWN` ; révocation → 401 immédiat et effacement du cache PWA ; e-mail « nouvel appareil » mis en file ; **sidecar tué / binaire absent / réseau Internet coupé → toutes les suites locales vertes** ; sidecar Go : `go test`, `govulncheck`, build reproductible sur les 4 cibles.
