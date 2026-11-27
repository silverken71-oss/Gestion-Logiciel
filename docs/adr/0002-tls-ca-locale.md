# ADR 0002 — TLS : CA locale à contraintes de nom, distribution (WP10)

- **Statut** : acceptée
- **Contexte** : §1.1, §5.8, §5.9, §9.2 ; corrige la faille RT-02 (HTTP en clair sur le LAN).

## Décisions

1. **CA locale ECDSA P-256 (10 ans)** générée au premier démarrage, extension **NameConstraints critique**
   (DNS : nom du PC, `local`, `localhost` ; IP : 10/8, 172.16/12, 192.168/16, 127/8, ::1, fc00::/7).
   Les contraintes sont appliquées par OpenSSL (test de poignée de main : un certificat signé par la CA
   pour un site Internet ou une IP publique est refusé). Le nom du PC est figé dans la CA à sa création ;
   s'il change, le certificat serveur ne porte plus que les noms que la CA a le droit de certifier
   (`nom.local` reste toujours couvert) plutôt que de forcer la réinstallation de la CA sur les postes.
2. **Clé de la CA** : PKCS#8 chiffré AES-256-GCM par la sous-clé HKDF `tls-ca` du keystore, fichier
   `data/tls/ca.key.enc` en 0600 (dossier 0700 ; ACL posées par l'installateur sous Windows). Écart
   assumé à §5.9 (« chiffrée dans `secrets` ») : un fichier évite d'écrire en base avant l'ouverture de
   la base et reste cohérent avec `master.key`. Si la clé ne peut pas être déchiffrée (restauration sur un
   autre poste), une CA neuve est créée (à réinstaller).
3. **Certificat serveur** 397 jours, SAN = noms et IP LAN ; régénéré à chaud (`setSecureContext`) si les
   adresses changent ou à J-30 par le job `cert-check` (audit `CERT_RENEWED`), CA inchangée. Sa clé
   privée est scellée comme celle de la CA (RT2-03) : `data/tls/server.key.enc` (AES-256-GCM, sous-clé
   HKDF `tls-server`, 0600), déchiffrée en mémoire au démarrage ; un ancien `server.key` en clair est
   scellé puis supprimé ; clé indéchiffrable (autre clé maîtresse) → nouveau certificat.
4. **HTTP 8080** : application complète uniquement pour une source ET un `Host` de boucle locale ;
   sinon page `/certificat.html`, `/ca.crt` et redirection 308 vers HTTPS (GET/HEAD ; autre méthode : 405).
   Gardes d'IP et d'hôte avant tout : pas de redirection ouverte.
5. **Zéro dépendance supplémentaire** : l'extension NameConstraints est encodée en DER par un module de
   ~100 lignes (`@peculiar/x509` ne l'expose pas) ; `tsyringe` (interne à x509) exige une API
   `Reflect.getMetadata` fournie par `tls/reflect-shim.ts` (le paquet `reflect-metadata` n'est pas
   dans la liste fermée).
6. **Garde d'hôte dynamique** : les noms autorisés sont ceux du certificat, réévalués à chaque requête
   (changement d'IP par DHCP). `--extra-name` / `GS_EXTRA_NAMES` ajoute des noms ou IP privées
   (nécessaire en Docker, où l'adresse vue de l'extérieur n'est pas celle d'une interface).
7. **Exécutable unique** : esbuild (dev) en un fichier CommonJS ; `import.meta.url` neutralisé, fichiers
   embarqués lus via `runtime/assets.ts` (`node:sea` `getRawAsset`, repli disque en développement) ;
   données de `pdfkit` / `fontkit` incorporées par plugin. L'injection du blob utilise **`postject`**
   (outil officiel de la documentation Node SEA), épinglé en `1.0.0-alpha.6` et téléchargé au build
   uniquement : il n'est pas une dépendance du projet et n'est pas livré.
8. **Signature reportée** (décision du client) : installateurs non signés ; SmartScreen et Gatekeeper
   documentés dans le guide ; binaire macOS signé ad hoc (obligatoire sur Apple Silicon).

## Conséquences

- Les postes installent la CA une fois ; les changements d'adresse ne demandent plus rien.
- Le conteneur Docker doit déclarer l'adresse de l'hôte (`GS_EXTRA_NAMES`).
- Le build de l'exécutable nécessite l'accès au registre npm (postject) ; à vendre/épingler par empreinte
  si le projet exige un build hors ligne.
