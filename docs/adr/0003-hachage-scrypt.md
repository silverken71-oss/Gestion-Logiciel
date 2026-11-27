# ADR 0003 — Hachage des mots de passe par scrypt natif

- Statut : acceptée (27/11/2026, lot WP1)
- Déroge à : `01-besoins.md` ENF-01 (« Argon2id ou bcrypt coût ≥ 12 »)

## Contexte

ENF-01 cite Argon2id ou bcrypt. Les deux imposent un module natif (`argon2`, `bcrypt`) ou une
implémentation JavaScript lente, incompatibles avec l'objectif « zéro module natif » (exécutable
SEA unique, §1.1). `node:crypto` fournit scrypt, fonction mémoire-dure recommandée par l'OWASP
Password Storage Cheat Sheet et acceptée par ASVS 4.0.3 (V2.4.3).

## Décision

- `server/src/crypto/password.ts` : scrypt `N=2^17, r=8, p=1, dkLen=32`, sel aléatoire 16 octets,
  `maxmem` 256 Mio, comparaison `timingSafeEqual`, normalisation NFC.
- Format versionné `$scrypt$v=1$ln=17,r=8,p=1$<sel>$<hash>` (base64 sans remplissage) ; ré-hachage
  transparent à la connexion si les paramètres stockés diffèrent ; paramètres lus bornés
  (`ln` 10–20) pour qu'un hachage altéré ne provoque pas de calcul démesuré.
- Sémaphore : 2 dérivations simultanées, file ≤ 20, sinon 503 `SERVICE_BUSY` (anti-DoS mémoire :
  128 Mio par dérivation).
- Identifiant inconnu, compte inactif ou verrouillé : exactement une dérivation (hachage factice),
  pour un temps de réponse indiscernable.

## Conséquences

- ~0,2–0,5 s par connexion sur un PC de cabinet ; acceptable (connexions peu fréquentes).
- Passage futur à Argon2id possible sans migration : nouveau préfixe de format, ré-hachage au fil
  des connexions.
