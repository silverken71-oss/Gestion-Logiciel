-- 0001_init.sql — schéma initial (docs/02-architecture.md §3). FICHIER IMMUABLE une fois publié :
-- toute évolution passe par une nouvelle migration numérotée (somme de contrôle vérifiée au démarrage).
--
-- Conventions : horodatages TEXT ISO-8601 UTC ('2026-11-27T08:15:00.000Z') ; dates de péremption
-- 'YYYY-MM-DD' ; quantités entières dans l'unité de stock ; booléens INTEGER CHECK (x IN (0,1)).

-- ---------------------------------------------------------------------------------------------
-- Comptes et sessions
-- ---------------------------------------------------------------------------------------------
CREATE TABLE users (
  id                   INTEGER PRIMARY KEY,
  username             TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(username) BETWEEN 3 AND 64),
  display_name         TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
  role                 TEXT NOT NULL CHECK (role IN ('admin','user')),
  password_hash        TEXT NOT NULL,              -- '$scrypt$v=1$ln=17,r=8,p=1$<sel b64>$<hash b64>'
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0,1)),
  is_active            INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  is_anonymized        INTEGER NOT NULL DEFAULT 0 CHECK (is_anonymized IN (0,1)),  -- RGPD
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

-- ---------------------------------------------------------------------------------------------
-- Réglages et secrets
-- ---------------------------------------------------------------------------------------------
CREATE TABLE settings (                            -- clés en liste blanche dans shared/schemas/settings.ts
  key        TEXT PRIMARY KEY CHECK (length(key) <= 64),
  value_json TEXT NOT NULL CHECK (json_valid(value_json) AND length(value_json) <= 4096),
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id)
);

CREATE TABLE secrets (                             -- AES-256-GCM (sous-clé HKDF de data/keys/master.key)
  name       TEXT PRIMARY KEY CHECK (name IN ('smtp_password','tls_ca_key','backup_private_key_wrapped')),
  key_id     TEXT NOT NULL,                        -- version de clé (rotation)
  nonce      BLOB NOT NULL CHECK (length(nonce) = 12),
  ciphertext BLOB NOT NULL,
  tag        BLOB NOT NULL CHECK (length(tag) = 16),
  updated_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------------------------------
-- Catalogue
-- ---------------------------------------------------------------------------------------------
CREATE TABLE categories (
  id                      INTEGER PRIMARY KEY,
  name                    TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(name) BETWEEN 1 AND 60),
  default_tracks_lot      INTEGER NOT NULL DEFAULT 0 CHECK (default_tracks_lot IN (0,1)),
  default_expiry_required INTEGER NOT NULL DEFAULT 0 CHECK (default_expiry_required IN (0,1)),
  is_archived             INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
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
  tracks_lot      INTEGER NOT NULL DEFAULT 0 CHECK (tracks_lot IN (0,1)),
  expiry_required INTEGER NOT NULL DEFAULT 0 CHECK (expiry_required IN (0,1)),
  cold_chain      INTEGER NOT NULL DEFAULT 0 CHECK (cold_chain IN (0,1)),
  narcotic        INTEGER NOT NULL DEFAULT 0 CHECK (narcotic IN (0,1)),
  sample          INTEGER NOT NULL DEFAULT 0 CHECK (sample IN (0,1)),
  had_stock       INTEGER NOT NULL DEFAULT 0 CHECK (had_stock IN (0,1)),   -- 1 dès la 1re entrée
  notes           TEXT CHECK (notes IS NULL OR length(notes) <= 140),      -- EF-92
  is_archived     INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  version         INTEGER NOT NULL DEFAULT 1,      -- verrouillage optimiste (PATCH)
  created_by      INTEGER NOT NULL REFERENCES users(id),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX products_search ON products(name_search) WHERE is_archived = 0;
CREATE INDEX products_category ON products(category_id);
CREATE TRIGGER products_never_deleted BEFORE DELETE ON products BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;

CREATE TABLE barcodes (
  id         INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  type       TEXT NOT NULL CHECK (type IN ('EAN13','EAN8','UPCA','CIP13','GTIN14','INTERNAL')),
  value      TEXT NOT NULL CHECK (length(value) BETWEEN 1 AND 64),   -- tel que saisi
  normalized TEXT NOT NULL UNIQUE,     -- GTIN-14 (14 chiffres) pour tous types GS1 ; 'INT:'||value sinon
  created_at TEXT NOT NULL,
  CHECK (type = 'INTERNAL' OR (length(normalized) = 14 AND normalized NOT GLOB '*[^0-9]*')),
  CHECK (type <> 'INTERNAL' OR normalized = 'INT:' || value)
);
CREATE INDEX barcodes_product ON barcodes(product_id);
-- Unicité globale (EF-13) : pour réutiliser le code d'un produit archivé, l'admin le retire d'abord.

CREATE TABLE locations (
  id                INTEGER PRIMARY KEY,
  name              TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(name) BETWEEN 1 AND 60),
  type              TEXT NOT NULL CHECK (type IN ('salle_soin','reserve','frigo','trousse_urgence','trousse_visite','autre')),
  check_period_days INTEGER CHECK (check_period_days IS NULL OR check_period_days BETWEEN 1 AND 365),
  is_archived       INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  created_at        TEXT NOT NULL,
  CHECK (check_period_days IS NULL OR type IN ('trousse_urgence','trousse_visite'))
);
CREATE TRIGGER locations_never_deleted BEFORE DELETE ON locations BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;

-- ---------------------------------------------------------------------------------------------
-- Lots et stock
-- ---------------------------------------------------------------------------------------------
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
-- Invariant 4.3-3 : un lot appartient à un seul produit, pour toujours ; jamais supprimé.
CREATE TRIGGER lots_product_immutable BEFORE UPDATE OF product_id ON lots
  WHEN NEW.product_id IS NOT OLD.product_id BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER lots_never_deleted BEFORE DELETE ON lots BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;

-- Drapeau interne : seul le trigger movements_apply le met à 1 le temps d'appliquer un mouvement.
CREATE TABLE _apply_ctx (
  id     INTEGER PRIMARY KEY CHECK (id = 1),
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0,1))
);

CREATE TABLE stock_lines (                         -- quantité matérialisée, modifiable UNIQUEMENT par trigger
  lot_id      INTEGER NOT NULL REFERENCES lots(id),
  location_id INTEGER NOT NULL REFERENCES locations(id),
  quantity    INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),            -- invariant 4.3-1
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (lot_id, location_id)
) WITHOUT ROWID;
CREATE INDEX stock_lines_location ON stock_lines(location_id) WHERE quantity > 0;
CREATE TRIGGER stock_lines_guard_upd BEFORE UPDATE ON stock_lines
  WHEN (SELECT active FROM _apply_ctx WHERE id = 1) IS NOT 1 BEGIN SELECT RAISE(ABORT,'STOCK_DIRECT_WRITE'); END;
CREATE TRIGGER stock_lines_guard_ins BEFORE INSERT ON stock_lines
  WHEN NEW.quantity <> 0 BEGIN SELECT RAISE(ABORT,'STOCK_DIRECT_WRITE'); END;
CREATE TRIGGER stock_lines_guard_del BEFORE DELETE ON stock_lines BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;

-- ---------------------------------------------------------------------------------------------
-- Inventaires
-- ---------------------------------------------------------------------------------------------
CREATE TABLE inventory_sessions (
  id             INTEGER PRIMARY KEY,
  location_id    INTEGER REFERENCES locations(id),   -- NULL = inventaire global
  status         TEXT NOT NULL CHECK (status IN ('EN_COURS','VALIDEE','ANNULEE')),
  zero_uncounted INTEGER NOT NULL DEFAULT 0 CHECK (zero_uncounted IN (0,1)),  -- EF-43
  started_by     INTEGER NOT NULL REFERENCES users(id),
  started_at     TEXT NOT NULL,
  closed_by      INTEGER REFERENCES users(id),
  closed_at      TEXT,
  CHECK ((status = 'EN_COURS') = (closed_at IS NULL)),
  CHECK ((closed_at IS NULL) = (closed_by IS NULL))
);
CREATE UNIQUE INDEX inventory_one_open ON inventory_sessions(COALESCE(location_id, 0)) WHERE status = 'EN_COURS';
-- Le service refuse aussi une session globale si une session d'emplacement est ouverte (et inversement).
CREATE TRIGGER inventory_sessions_closed BEFORE UPDATE ON inventory_sessions
  WHEN OLD.status <> 'EN_COURS' BEGIN SELECT RAISE(ABORT,'INVENTORY_CLOSED'); END;
CREATE TRIGGER inventory_sessions_no_delete BEFORE DELETE ON inventory_sessions
  BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;

CREATE TABLE inventory_lines (
  session_id   INTEGER NOT NULL REFERENCES inventory_sessions(id),
  lot_id       INTEGER NOT NULL REFERENCES lots(id),
  location_id  INTEGER NOT NULL REFERENCES locations(id),
  counted_qty  INTEGER NOT NULL CHECK (counted_qty BETWEEN 0 AND 1000000),
  counted_by   INTEGER NOT NULL REFERENCES users(id),
  counted_at   TEXT NOT NULL,
  PRIMARY KEY (session_id, lot_id, location_id)
) WITHOUT ROWID;
-- Théorique = stock_lines courant ; à la validation, écart = compté − stock courant.
CREATE TRIGGER inventory_lines_open_ins BEFORE INSERT ON inventory_lines
  WHEN (SELECT status FROM inventory_sessions WHERE id = NEW.session_id) IS NOT 'EN_COURS'
  BEGIN SELECT RAISE(ABORT,'INVENTORY_CLOSED'); END;
CREATE TRIGGER inventory_lines_open_upd BEFORE UPDATE ON inventory_lines
  WHEN (SELECT status FROM inventory_sessions WHERE id = OLD.session_id) IS NOT 'EN_COURS'
    OR NEW.session_id IS NOT OLD.session_id
  BEGIN SELECT RAISE(ABORT,'INVENTORY_CLOSED'); END;
CREATE TRIGGER inventory_lines_open_del BEFORE DELETE ON inventory_lines
  WHEN (SELECT status FROM inventory_sessions WHERE id = OLD.session_id) IS NOT 'EN_COURS'
  BEGIN SELECT RAISE(ABORT,'INVENTORY_CLOSED'); END;

-- ---------------------------------------------------------------------------------------------
-- Mouvements (journal immuable, seule voie d'écriture du stock)
-- ---------------------------------------------------------------------------------------------
CREATE TABLE movements (
  id                   INTEGER PRIMARY KEY,
  operation_id         TEXT NOT NULL CHECK (length(operation_id) = 36),   -- UUID v4 client (idempotence)
  line_no              INTEGER NOT NULL CHECK (line_no BETWEEN 1 AND 500),
  type                 TEXT NOT NULL CHECK (type IN ('ENTREE','SORTIE','TRANSFERT','REGULARISATION','ANNULATION')),
  lot_id               INTEGER NOT NULL REFERENCES lots(id),
  from_location_id     INTEGER REFERENCES locations(id),
  to_location_id       INTEGER REFERENCES locations(id),
  quantity             INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
  reason               TEXT CHECK (reason IS NULL OR reason IN
                         ('SOIN','PERIME','CASSE','PERTE','DON','AUTRE','INVENTAIRE','CORRECTION','CONTROLE_TROUSSE')),
  note                 TEXT CHECK (note IS NULL OR length(note) <= 140),
  fefo_override        INTEGER NOT NULL DEFAULT 0 CHECK (fefo_override IN (0,1)),
  cancels_movement_id  INTEGER UNIQUE REFERENCES movements(id),           -- annulé une seule fois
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

-- ---------------------------------------------------------------------------------------------
-- Trousses
-- ---------------------------------------------------------------------------------------------
CREATE TABLE kit_items (                           -- contenu attendu d'une trousse (EF-60)
  location_id INTEGER NOT NULL REFERENCES locations(id),
  product_id  INTEGER NOT NULL REFERENCES products(id),
  target_qty  INTEGER NOT NULL CHECK (target_qty BETWEEN 1 AND 10000),
  PRIMARY KEY (location_id, product_id)
) WITHOUT ROWID;

CREATE TABLE kit_checks (                          -- immuable
  id          INTEGER PRIMARY KEY,
  location_id INTEGER NOT NULL REFERENCES locations(id),
  user_id     INTEGER NOT NULL REFERENCES users(id),
  checked_at  TEXT NOT NULL,
  result      TEXT NOT NULL CHECK (result IN ('CONFORME','NON_CONFORME')),
  note        TEXT CHECK (note IS NULL OR length(note) <= 140)
);
CREATE INDEX kit_checks_location ON kit_checks(location_id, checked_at);
CREATE TRIGGER kit_checks_no_update BEFORE UPDATE ON kit_checks BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER kit_checks_no_delete BEFORE DELETE ON kit_checks BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;

CREATE TABLE kit_check_lines (                     -- immuable
  check_id       INTEGER NOT NULL REFERENCES kit_checks(id),
  product_id     INTEGER NOT NULL REFERENCES products(id),
  expected_qty   INTEGER NOT NULL CHECK (expected_qty >= 0),
  present_qty    INTEGER NOT NULL CHECK (present_qty >= 0),
  nearest_expiry TEXT CHECK (nearest_expiry IS NULL OR date(nearest_expiry) IS nearest_expiry),
  conforming     INTEGER NOT NULL DEFAULT 0 CHECK (conforming IN (0,1)),
  PRIMARY KEY (check_id, product_id)
) WITHOUT ROWID;
CREATE TRIGGER kit_check_lines_no_update BEFORE UPDATE ON kit_check_lines BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER kit_check_lines_no_delete BEFORE DELETE ON kit_check_lines BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;

-- ---------------------------------------------------------------------------------------------
-- Alertes, planificateur, e-mails
-- ---------------------------------------------------------------------------------------------
CREATE TABLE alerts (
  id                INTEGER PRIMARY KEY,
  type              TEXT NOT NULL CHECK (type IN ('RUPTURE','STOCK_BAS','PEREMPTION_PROCHE','PERIME',
                                                 'CONTROLE_TROUSSE_RETARD','TROUSSE_INCOMPLETE')),
  dedup_key         TEXT NOT NULL CHECK (length(dedup_key) <= 100),   -- ex. 'PERIME|lot:42'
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
  kind            TEXT NOT NULL CHECK (kind IN ('DIGEST','REMINDER','SECURITY')),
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

-- ---------------------------------------------------------------------------------------------
-- Journal d'audit (chaîne HMAC, §5.11)
-- ---------------------------------------------------------------------------------------------
CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ts          TEXT NOT NULL,
  user_id     INTEGER REFERENCES users(id),        -- NULL = système ou anonyme (échec de connexion)
  action      TEXT NOT NULL CHECK (length(action) <= 64),
  entity_type TEXT CHECK (entity_type IS NULL OR length(entity_type) <= 32),
  entity_id   TEXT CHECK (entity_id IS NULL OR length(entity_id) <= 64),
  ip          TEXT CHECK (ip IS NULL OR length(ip) <= 45),
  data_json   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data_json) AND length(data_json) <= 16384),
  prev_hmac   TEXT NOT NULL CHECK (length(prev_hmac) = 64),  -- hmac de la ligne précédente ('0'*64 pour la 1re)
  hmac        TEXT NOT NULL UNIQUE CHECK (length(hmac) = 64)  -- HMAC-SHA256(clé audit, prev_hmac || JSON canonique)
);
CREATE INDEX audit_ts ON audit_log(ts);
CREATE INDEX audit_user ON audit_log(user_id, ts);
CREATE INDEX audit_action ON audit_log(action, ts);
CREATE TABLE _audit_purge (cutoff TEXT NOT NULL);  -- vide hors purge
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log
  WHEN NOT EXISTS (SELECT 1 FROM _audit_purge WHERE OLD.ts < cutoff) BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
