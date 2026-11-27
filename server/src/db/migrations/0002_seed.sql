-- 0002_seed.sql — données initiales (§3). FICHIER IMMUABLE une fois publié.
-- Les 4 emplacements par défaut (EF-30) et le compte admin sont créés par l'assistant d'installation.

-- Ligne unique du drapeau d'application des mouvements.
INSERT INTO _apply_ctx (id, active) VALUES (1, 0);

-- 6 catégories prédéfinies (EF-11) avec leurs drapeaux par défaut (EF-12).
INSERT INTO categories (name, default_tracks_lot, default_expiry_required, created_at) VALUES
  ('Médicament',          1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('Consommable médical', 0, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('Hygiène',             0, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('Ménager',             0, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('Vaccin',              1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('Autre',               0, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- Réglages par défaut : identiques à SETTINGS_DEFAULTS (shared/src/schemas/settings.ts, vérifié par test).
INSERT INTO settings (key, value_json, updated_at) VALUES
  ('cabinetName',          '"Mon cabinet"',     strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('timezone',             '"Europe/Paris"',    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('expiryTiers',          '[90,30,7]',         strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('defaultKitPeriodDays', '30',                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('sessionIdleMinutes',   '30',                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('recomputeTime',        '"00:05"',           strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('auditRetentionYears',  '3',                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('soundFeedback',        'true',              strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('offlineEnabled',       'true',              strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('email.enabled',        'false',             strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('email.host',           '""',                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('email.port',           '465',               strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('email.security',       '"tls"',             strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('email.username',       '""',                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('email.from',           '""',                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('email.recipients',     '[]',                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('email.sendTime',       '"07:30"',           strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('backup.externalDir',   '""',                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('backup.keep',          '14',                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('backup.dailyTime',     '"02:30"',           strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('backup.publicKey',     '""',                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Identifiant d'instance (128 bits aléatoires) : lie le cache hors ligne du navigateur à ce serveur.
  ('system.instanceId',    json_quote(lower(hex(randomblob(16)))), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
