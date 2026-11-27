# Politique de sécurité

## Signaler une vulnérabilité

Merci de **ne pas ouvrir de ticket public**. Utilisez le signalement privé de vulnérabilité de la
forge (onglet « Security » → « Report a vulnerability »). Indiquez la version, les étapes de
reproduction et l'impact estimé. Nous accusons réception sous 7 jours et visons un correctif sous
90 jours, avec mention du signalement si vous le souhaitez.

## Périmètre

- Serveur, application web, installateurs et procédures documentées.
- Hors périmètre : un attaquant disposant déjà des droits d'administration du système hôte
  (voir `docs/02-architecture.md` §5.1).

## Principes appliqués

Cible OWASP ASVS 4.0.3 niveau 2 : aucune donnée patient ; sessions serveur ; contrôle d'accès
refusé par défaut ; validation stricte des entrées ; journal d'audit chaîné par HMAC ; secrets
chiffrés au repos ; aucune télémétrie ; dépendances minimales, versions exactes, scripts
d'installation désactivés, audit automatisé en intégration continue.

## Versions prises en charge

Seule la dernière version publiée reçoit des correctifs de sécurité.
