# ADR 0071 — Restauration : schéma canonique et clé maîtresse transportée (RT-01)

- Statut : acceptée (27/11/2026, correctif red team n°1)
- Concerne : `02-architecture.md` §5.11, §5.12 ; complète l'ADR 0070 (décisions 5 et 6) ;
  rapport `docs/securite/rapport-redteam-1.md` (RT-01)

## Contexte

Une sauvegarde `.gsbak` contient la base **et la clé maîtresse** (`master.key`), pour qu'un poste
neuf puisse tout restaurer avec le seul code de récupération (§5.12). Conséquence relevée par RT-01 :
un administrateur applicatif qui détient le code (il le reçoit à l'installation ou par rotation)
peut déchiffrer une sauvegarde, modifier la base (données, triggers, vues…), **recalculer la chaîne
d'audit HMAC avec la clé maîtresse embarquée**, puis rechiffrer le tout. Avant correctif, la
restauration n'en voyait rien : `integrity_check`, `foreign_key_check` et les sommes de
`schema_migrations` étaient tous satisfaits.

## Décisions

1. **Schéma canonique obligatoire** (`server/src/db/schema-fingerprint.ts`,
   `restore.ts:assertCanonicalSchema`). Avant toute migration de la copie :
   - `schema_migrations` doit contenir exactement les versions `1..v` avec les SHA-256 des
     migrations connues (`SCHEMA_MIGRATIONS` sinon) ;
   - `sqlite_schema` (hors objets internes `sqlite_%`), normalisé (fins de ligne, espaces de bord)
     et trié, doit être **identique** au schéma obtenu en appliquant les migrations `1..v` sur une
     base vierge en mémoire. Tout objet (table, vue, index, trigger) ajouté, retiré ou dont la DDL
     diffère fait refuser la restauration (`SCHEMA_MISMATCH`). Le schéma canonique est mémoïsé par
     liste de sommes de migrations.
   - L'empreinte SHA-256 du schéma restauré est consignée.
2. **Chaîne d'audit restaurée** : refus si rompue (`AUDIT_CHAIN`), sauf rupture déjà déclarée dans
   le manifest. Dans ce cas, la restauration est acceptée mais **explicitement signalée** : entrée
   `AUDIT_VERIFIED {ok:false, context:'restore', firstBrokenId}` dans la nouvelle base, et
   `auditOk:false` dans `BACKUP_RESTORED`.
3. **Traçabilité dans la NOUVELLE base** : `BACKUP_RESTORED` consigne l'empreinte SHA-256 du fichier
   `.gsbak` téléversé (`backupSha256`), celle de la base (`dbSha256`), l'empreinte du schéma,
   l'auteur tel qu'il existait **avant** remplacement (`restoredBy` : id, identifiant, nom affiché —
   les identifiants numériques peuvent différer d'une base à l'autre), la tête de la chaîne d'audit
   remplacée (`previousAuditHead`, égale au `lastHmac` du manifest de la sauvegarde `-pre`),
   `masterKeyReplaced` et le nom de la sauvegarde préalable.

## Question de la clé maîtresse transportée (évaluée, risque résiduel accepté)

| Option | Effet | Coût / inconvénient |
|---|---|---|
| A. Statu quo + décisions 1-3 | Interdit tout piège structurel persistant ; la restauration est traçable, liée à la sauvegarde `-pre` et à l'ancienne tête de chaîne | Les **données** d'une sauvegarde forgée par un détenteur du code restent acceptées avec une chaîne d'audit valide |
| B. Restauration « données seules » dans un schéma fraîchement migré | Même garantie structurelle que A | Gros chantier (import table par table, contraintes, séquences) ; n'empêche pas non plus la reforge des données |
| C. Signature de l'en-tête par une sous-clé serveur + mode « reprise après sinistre » explicite quand la clé maîtresse diffère | Détecte une sauvegarde qui ne vient pas de ce serveur | Inopérant sur un poste neuf (cas nominal de la reprise : aucune clé locale), et un admin restaurant sur le même poste dispose déjà de la clé dans la sauvegarde qu'il manipule |
| D. Ne plus transporter la clé maîtresse | Chaîne d'audit non reforgeable | Casse l'exigence « PC neuf + code seul » (§5.12, ENF-31) : secrets SMTP et chaîne illisibles après sinistre |

**Décision : option A.** La garantie d'immuabilité de l'audit vaut **contre les utilisateurs et
contre les modifications en ligne** ; elle ne peut pas valoir contre le détenteur du code de
récupération, qui détient par construction de quoi tout reconstruire (même statut que
l'administrateur système, hors périmètre §5.1). Ce que le correctif garantit :

- aucune logique SQL (trigger, vue) ne peut être introduite par une sauvegarde ;
- toute restauration laisse une trace, dans la base qui continue de vivre, de qui l'a faite, de
  quel fichier exact, et de la tête de chaîne remplacée ; la sauvegarde `-pre` (copie externe
  comprise) conserve l'état antérieur et permet la confrontation.

Mesures complémentaires recommandées (organisationnelles) : conserver la fiche de secours sous
double contrôle (code non connu du seul administrateur applicatif), copie externe hors de portée de
l'administrateur applicatif, rotation du code après départ d'un administrateur. À réévaluer si le
périmètre impose un jour une non-répudiation forte (ancrage externe périodique de la tête de chaîne,
par ex. courriel au responsable).

## Conséquences

- Une évolution de schéma passe obligatoirement par une migration : toute modification manuelle de
  la base (outil SQLite externe) rend ses sauvegardes non restaurables (`SCHEMA_MISMATCH`), ce qui
  est voulu.
- Coût : une base vierge en mémoire migrée par version rencontrée (quelques millisecondes).
