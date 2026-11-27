# ADR 0005 — Précisions et renforcements apportés par le socle (WP0)

- Statut : acceptée (27/11/2026, lot WP0)
- Concerne : `02-architecture.md` §3, §4, §9.1

## Contexte

En implémentant le socle, quelques points du contrat étaient implicites ou incomplets. Les choix
ci-dessous les précisent sans changer le comportement fonctionnel ; ils sont figés avec les contrats.

## Décisions

1. **Routes** (`shared/src/contracts/routes.ts`)
   - `GET /health` est servi sous le préfixe : `/api/v1/health` ; `GET /ca.crt` reste à la racine
     (page d'installation du certificat sur le port HTTP).
   - `RouteDef` gagne des champs optionnels : `params` (schéma des paramètres de chemin), `status`
     (statut de succès), `bodyKind` (`json` | `csv` | `binary`), `bodyLimit`,
     `allowWhenPasswordChangeRequired` (me, password, logout) et `adminWhen` (élévation à admin selon
     les paramètres, utilisée par `GET /exports/:report` pour `movements` et `audit`). Le contrôle
     reste ainsi centralisé dans `register-route.ts` plutôt que dispersé dans les services.
   - Toutes les routes ont `remote` absent (= `false`) : les autorisations du canal distant et les
     routes du §10.6 seront ajoutées par WP13.
2. **Contrôle d'accès** : ordre canal → session → compte actif → rôle → `must_change_password` →
   type de contenu (415) → CSRF/Origin (point d'extension WP1) → validation zod. Le type de contenu
   est vérifié après l'authentification pour ne rien révéler à un anonyme. Toute route Fastify
   ajoutée hors registre fait échouer le démarrage (hook `onRoute`). Les réponses sont filtrées par
   leur schéma zod (clés non déclarées retirées).
3. **Schéma SQL** (`0001_init.sql`) — renforcements par triggers/CHECK, en plus du §3 :
   `products`, `locations`, `lots` jamais supprimés ; `lots.product_id` immuable (invariant 4.3-3) ;
   `inventory_sessions` figée une fois clôturée ; `kit_checks`/`kit_check_lines` immuables
   (annoncé au §3 mais non écrit) ; triggers `inventory_lines` écrits (annoncés au §3) ;
   cohérence `closed_at`/`closed_by` ; `barcodes.normalized = 'INT:'||value` pour les codes
   internes ; longueur 64 de `audit_log.hmac`/`prev_hmac` ; garde `stock_lines` en
   `IS NOT 1` (refus aussi si la ligne `_apply_ctx` manque).
4. **Réglages** : une clé par valeur dans `settings` (`cabinetName`, `email.host`, `backup.keep`…),
   liste blanche et défauts dans `shared/src/schemas/settings.ts`, identiques au seed (test).
   `system.instanceId` (128 bits) est généré par le seed.
5. **Audit** : identifiant calculé sous `BEGIN IMMEDIATE` (`max(sqlite_sequence, MAX(id)) + 1`) pour
   inclure `id` dans le HMAC ; clés sensibles masquées (`password`, `token`, `secret`, `csrf`…)
   et données > 16 Kio remplacées par `{truncated:true}` plutôt que de bloquer l'action.
   Vérification : la première ligne part de `'0'×64` ou d'un `lastPurgedHmac` d'une entrée
   `AUDIT_PURGED` (ancre posée par la purge, WP7).
6. **Outillage** : Vitest 4.1 (corrige des vulnérabilités de `@vitest/mocker` ≤ 4.1.11) avec Vite 6
   (compatible) ; `@playwright/test` dans `e2e/` (navigateurs non installés par `npm ci`).
   L'installation initiale de Vitest 4.1 a nécessité une fois `--legacy-peer-deps` (bogue npm 10
   sur les pairs optionnels) ; `npm ci` et `npm install` fonctionnent ensuite normalement.

## Point signalé à WP5

L'exemple d'acceptation EF-23 `01034009123456781726063010AB12` contient le GTIN `03400912345678`
dont la clé de contrôle est fausse (clé correcte : 6). Le §7 exige une clé vérifiée : WP5 doit
soit corriger l'exemple (`…5676…`), soit documenter le comportement attendu.
