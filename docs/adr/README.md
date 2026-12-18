# Décisions d'architecture (ADR)

Toute dérogation à `docs/02-architecture.md` est consignée ici (`NNNN-titre.md`).

| N° | Titre | Statut |
|---|---|---|
| 0001 | Pile technique (réservé, cf. §0) | à rédiger |
| [0002](0002-tls-ca-locale.md) | TLS : CA locale à contraintes de nom, distribution (WP10) | acceptée |
| [0003](0003-hachage-scrypt.md) | Hachage scrypt plutôt qu'Argon2id/bcrypt | acceptée |
| [0004](0004-compatibilite-node-22.md) | Compatibilité Node 22.22+ en plus de Node 24 | acceptée |
| [0005](0005-precisions-socle-wp0.md) | Précisions et renforcements apportés par le socle (WP0) | acceptée |
| [0070](0070-sauvegarde-audit-wp7.md) | Sauvegarde chiffrée, restauration et audit admin (WP7) | acceptée |
| [0071](0071-restauration-schema-cle-maitresse.md) | Restauration : schéma canonique et clé maîtresse transportée (RT-01) | acceptée |
| [0010](0010-precisions-wp1.md) | Précisions apportées par le lot Auth & HTTP (WP1) | acceptée |
| [0080](0080-application-electron.md) | Application de bureau Electron (poste principal / secondaire, CA épinglée) | acceptée |
| [0081](0081-mises-a-jour.md) | Mises à jour depuis l'application (manifeste signé SSHSIG, installation, redémarrage) | acceptée |
