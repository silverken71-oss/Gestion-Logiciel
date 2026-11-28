# Phase 2 — Étude des solutions d'accès distant gratuites

> Statut : **étude préparatoire, aucune décision prise.** Ce document complète
> `02-architecture.md` §10 (qui retenait Tailscale Funnel sous réserve) et répond à la
> décision client n° 2 de `01-besoins.md` §8.7 : *« l'accès distant doit rester 100 % gratuit
> pour chaque cabinet ; Tailscale Funnel n'est retenu que s'il est gratuit pour un usage
> professionnel, sinon étudier une alternative gratuite »*.
>
> Date de la recherche : **28/11/2026**.

## 1. Exigences de référence

| Réf. | Exigence | Source |
|---|---|---|
| R1 | Appareil distant : **navigateur seul** (téléphone, tablette, PC), rien à installer | EF-110, EF-111 |
| R2 | Côté serveur : **tout embarqué dans le logiciel** (aucun outil séparé à installer) | EF-111 |
| R3 | **Aucun port à ouvrir** sur la box : tunnel sortant | EF-112 |
| R4 | **Chiffrement de bout en bout** : TLS terminé sur le PC du cabinet, le relais ne voit pas le contenu (mots de passe, codes 2FA, données de stock) | EF-112 |
| R5 | **100 % gratuit pour un usage professionnel**, durablement, pour chaque cabinet ; idéalement aucun compte tiers (un compte gratuit créé une fois est toléré s'il n'y a pas d'autre option) | §8.7-2 |
| R6 | Activation en quelques clics par un admin non informaticien | EF-111 |
| R7 | Panne du module distant sans effet sur le local | EF-114 |

Rappels de contexte : aucune donnée patient n'est traitée (pas d'HDS requis), mais des
**identifiants d'accès, codes TOTP et cookies d'appareil** transitent ; la mise en œuvre
applicative (appairage QR, 2FA, politique du canal distant, `RemoteProvider`) décrite en
§10.3–10.6 reste valable quelle que soit l'option de transport.

## 2. Méthode et limites des sources

- Recherche effectuée le 28/11/2026 par moteur de recherche. **Les pages des éditeurs
  (tailscale.com, ngrok.com, etc.) n'ont pas pu être ouvertes directement** depuis
  l'environnement de recherche (domaines non autorisés) : les citations ci-dessous proviennent
  des extraits indexés des pages officielles, complétés par des sources secondaires signalées
  comme telles. **Avant toute décision, relire les pages officielles citées** (tarifs et CGU
  changent souvent : Tailscale a refondu ses offres le 08/04/2026, ngrok aurait resserré son
  offre gratuite début 2026).
- « Gratuit pro » = l'offre gratuite autorise explicitement ou n'interdit pas l'usage par une
  activité professionnelle (un cabinet libéral est une activité lucrative).

## 3. Tableau comparatif

Légende : ✅ conforme · ❌ non conforme · ⚠️ ambigu / partiel.

| # | Option | R5 Gratuit pro | R4 Bout en bout | R1 Navigateur seul | R2 Embarquable Node / licence | R3 Aucun port | Action unique de l'admin | Complexité projet |
|---|---|---|---|---|---|---|---|---|
| 1 | **Tailscale Funnel** (offre Personal) | ❌ « only suitable for non-commercial use » | ✅ relais TCP/SNI, TLS sur le PC | ✅ | ✅ sidecar Go `tsnet` (BSD-3) | ✅ | Compte Tailscale (Google/MS/Apple/GitHub), autoriser Funnel | Moyenne |
| 2 | **Cloudflare Tunnel** (compte gratuit) | ✅ offre Free/Zero Trust Free « teams under 50 users » (usage pro admis) | ❌ Cloudflare termine le TLS | ✅ | ✅ binaire `cloudflared` (Apache-2.0) | ✅ | Compte Cloudflare **+ nom de domaine payant** (~10 €/an) délégué à Cloudflare | Faible (code), élevée (admin) |
| 2b | Cloudflare **Quick Tunnel** (sans compte) | ❌ « testing and development, not for deploying a production website » | ❌ | ✅ | ✅ | ✅ | Aucune | Faible — URL aléatoire à chaque démarrage, 200 requêtes simultanées, pas de SSE |
| 3 | **ngrok** (Free) | ⚠️ non interdit explicitement trouvé, mais 1 Go/mois, page interstitielle sur tout le trafic HTML | ❌ en gratuit (endpoints TLS « that you terminate yourself, which require a paid plan ») | ⚠️ interstitiel ngrok à chaque visite | ✅ SDK `@ngrok/ngrok` (MIT/Apache, à vérifier) | ✅ | Compte ngrok + jeton | Faible |
| 4 | **Pinggy** (Free) | ⚠️ | ⚠️ tunnels TLS « bring your own certs » possibles | ✅ | ⚠️ client SSH (pas de SDK Node officiel) | ✅ | Aucune | — **inutilisable** : tunnel coupé après 60 min, nouvelle URL à chaque redémarrage |
| 5 | **localtunnel / serveo** | ⚠️ services bénévoles sans CGU claires | ❌ TLS terminé par le service | ⚠️ localtunnel affiche une page de mot de passe | ✅ `localtunnel` (MIT) | ✅ | Aucune | Faible — localtunnel **non maintenu** (~2022), serveo sans garantie |
| 6 | **bore** (bore.pub public) | ⚠️ gratuit, sans compte, sans garantie | ⚠️ TCP brut : chiffrement à fournir soi-même, mais **aucun nom de domaine → pas de certificat reconnu** | ❌ avertissement certificat dans le navigateur | ✅ (MIT, Rust) | ✅ | Aucune | — inadapté tel quel |
| 7 | **zrok** (zrok.io hébergé, NetFoundry) | ⚠️ gratuit (5 à 10 Go/jour selon sources), pas d'interdiction trouvée ; « Production workloads… Talk to NetFoundry » | ❌ partage public : « the public global reverse proxy… will terminate TLS » ; ✅ partage privé mais exige zrok sur l'appareil | ❌ en privé / ✅ en public | ✅ binaire Go (Apache-2.0) | ✅ | Compte zrok (invitation e-mail) | Moyenne |
| 7b | **zrok auto-hébergé** | voir option 12 (coût VPS) | ✅ possible avec frontend personnalisé | ✅ | ✅ Apache-2.0 | ✅ | Aucune (si l'opérateur le fournit) | Élevée |
| 8 | **NetBird** (cloud Free) | ⚠️ 5 utilisateurs / 100 machines, usage commercial non précisé | ❌ / ⚠️ proxy inverse intégré depuis v0.65 (02/2026) : terminaison TLS probable côté NetBird ; sinon client WireGuard requis | ❌ (client requis hors proxy) | ⚠️ client BSD-3, serveur AGPL-3 depuis v0.53 | ✅ | Compte NetBird | Élevée |
| 9 | **Headscale** (serveur de contrôle Tailscale libre) | ✅ logiciel libre (BSD-3) mais **VPS nécessaire** | ✅ (WireGuard) | ❌ **pas de Funnel** (demande de fonctionnalité ouverte) → client Tailscale requis sur l'appareil | ✅ | ✅ | — | Élevée |
| 10 | **ZeroTier** (Free) | ❌ « testing, non-commercial, and personal use » ; usage commercial = « any use… in support of a revenue-generating organization » | ✅ | ❌ client requis | ⚠️ | ✅ | — | — |
| 11 | **WebRTC pair-à-pair** (page statique + signalisation + STUN/TURN) | ✅ si signalisation/TURN gratuits : STUN Cloudflare « free and unlimited », TURN Cloudflare 1 000 Go/mois gratuits (compte **du projet**, pas du cabinet), Metered Open Relay 20 Go/mois | ✅ DTLS PC↔navigateur ; **empreinte épinglée via le QR d'appairage** = immunisé contre un MITM de la signalisation | ✅ (page chargée depuis une origine HTTPS statique) | ✅ `werift` (MIT, TS pur) ou `node-datachannel` (MPL-2.0) | ✅ | Aucune | **Très élevée** (HTTP sur DataChannel, service worker) |
| 12 | **Relais communautaire SNI passthrough** (projet ou association) | ✅ gratuit pour le cabinet ; coût ~5 €/mois + domaine ~12 €/an supporté par l'opérateur | ✅ relais = proxy TCP routant sur le SNI ; certificat Let's Encrypt **DNS-01 obtenu par le PC**, clé privée locale | ✅ | ✅ client tunnel en Node pur (à écrire, ~500 lignes) ou `frpc` (Apache-2.0) ; serveur `frps` (Apache-2.0) ou relais maison | ✅ | **Aucune** (clic « Activer », pas de compte) | Moyenne (client) + exploitation d'un service |
| 13 | **UPnP / IPv6 + DNS dynamique** | ✅ (DuckDNS/dynv6 gratuits, Let's Encrypt gratuit) | ✅ TLS sur le PC | ✅ | ✅ libs UPnP/NAT-PMP npm (MIT/Apache) | ❌ **ouvre un port** (automatiquement) | Aucune si la box coopère | Moyenne ; échoue souvent (CGNAT, UPnP désactivé, pare-feu IPv6 des box) |

## 4. Fiches par option

### 4.1 Tailscale Funnel — option actuelle de §10, **non conforme à R5**
- **Gratuit pro : non.** FAQ tarifaire officielle : l'offre Personal « is only suitable for
  non-commercial use of Tailscale » ; page des offres : Personal « is not intended for
  commercial use ». Refonte du 08/04/2026 (billet « Tailscale pricing update: clearer plans,
  more value ») : Personal Plus supprimé, Personal porté à 6 utilisateurs, Starter renommé
  **Standard (8 $/utilisateur/mois)** — l'offre payante la moins chère pour un usage pro.
- Ambiguïté résiduelle : les CGU parlent de « personal use or internal business purposes » ;
  la FAQ et la page des offres sont en revanche explicites. Un cabinet libéral est une
  activité lucrative → **ne pas compter sur l'offre gratuite**. Une tolérance de fait n'est pas
  une garantie durable.
- Technique (confirmé) : « Funnel relay servers do not decrypt the traffic between public
  devices and your device » ; Funnel disponible « for all plans » (bêta), ports 443/8443/10000,
  limites de débit « non-configurable », non publiées.
- Conserver comme **fournisseur optionnel payant** derrière `RemoteProvider` (cabinet ou
  intégrateur qui souscrit Standard).
- Sources : https://tailscale.com/pricing/faq · https://tailscale.com/plans/ ·
  https://tailscale.com/blog/pricing-v4 · https://tailscale.com/legal/terms ·
  https://tailscale.com/kb/1223/funnel (consultées via index le 28/11/2026).

### 4.2 Cloudflare Tunnel — gratuit pro mais **non conforme à R4** (et domaine payant)
- Gratuit pro : oui en pratique (offre Zero Trust Free 0 €, « teams under 50 users », sans
  échéance ; CGU Self-Serve sans restriction trouvée pour l'usage pro — texte à relire).
- Bout en bout : **non**, le TLS du visiteur est terminé à la périphérie Cloudflare, qui voit
  mots de passe et codes 2FA. Un vrai passthrough TCP (Spectrum) relève d'offres payantes /
  Enterprise ou exige `cloudflared` côté client (contraire à R1).
- Domaine requis (~10–15 €/an) → contraire à R5 strict. Quick Tunnels sans compte :
  « meant to be used for testing and development, not for deploying a production website »,
  « doesn't guarantee any SLA », URL aléatoire, 200 requêtes simultanées, pas de SSE.
  Nouveauté 02/10/2026 : Quick Tunnels protégés par e-mail (toujours réservé aux essais).
- Sources : https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/ ·
  https://developers.cloudflare.com/changelog/post/2026-10-02-protected-quick-tunnels/ ·
  https://www.cloudflare.com/plans/sase-zero-trust.md · https://www.cloudflare.com/terms/.

### 4.3 ngrok — offre gratuite trop limitée, TLS de bout en bout payant
- Gratuit : 1 domaine de développement, 1 Go sortant/mois, **page interstitielle injectée
  devant tout trafic HTML** (anti-hameçonnage), quotas et débits limités ; CGU sur l'usage
  commercial non trouvées dans les extraits. Endpoints TLS terminés chez soi : « require a
  paid plan » (Hobbyist / Pay-as-you-go).
- Avantage notable : SDK embarquable en Node (pas de binaire séparé).
- Sources : https://ngrok.com/docs/pricing-limits/free-plan-limits ·
  https://ngrok.com/docs/endpoints/tls · https://ngrok.com/docs/guides/licensing/.

### 4.4 Pinggy, localtunnel, serveo, bore — services « de dépannage »
- Pinggy Free : tunnel coupé à 60 min et nouvelle URL à chaque redémarrage (sources
  secondaires : https://pinggy.io/ , https://freetier.co/directory/products/pinggy) ;
  payant dès ~2–3 $/mois.
- localtunnel : non maintenu depuis ~2022 (https://tailscale.com/learn/ngrok-alternatives) ;
  serveo : toujours actif mi-2026 (domaines déplacés vers `serveousercontent.com`) mais sans
  engagement ni bout en bout.
- bore.pub : gratuit sans compte, mais TCP brut sans TLS ni nom de domaine → pas de
  certificat reconnu par les navigateurs (caméra/service worker impossibles hors contexte
  sécurisé). Source : https://dev.co/devops/open-source/bore.
- **Aucun n'est durable ni conforme** ; aucun opérateur responsable identifiable.

### 4.5 zrok (OpenZiti / NetFoundry)
- Hébergé gratuit (quota journalier 5–10 Go selon les sources ; partages coupés au
  dépassement), pas d'interdiction pro trouvée, mais orientation vers une offre commerciale
  pour la « production ».
- Partage **public** (seul compatible R1) : « the public global reverse proxy provided by
  NetFoundry, zrok.io, will terminate TLS » ; les répartiteurs journalisent URL et en-têtes →
  **non conforme R4**. Partage **privé** : chiffré de bout en bout mais exige zrok sur
  l'appareil → non conforme R1.
- Auto-hébergé (Apache-2.0, « no limits ») avec frontend personnalisé : revient à l'option 12
  avec une pile plus lourde (contrôleur Ziti + routeurs).
- Sources : https://zrok.io/pricing · https://netfoundry.io/docs/zrok/myzrok/service-limits ·
  https://openziti.discourse.group/t/e2e-tls-termination/4611 ·
  https://netfoundry.io/docs/zrok/concepts/personalized-frontend.

### 4.6 NetBird, Headscale, ZeroTier — réseaux maillés : client requis
- Tous reposent sur WireGuard/agent installé sur **chaque appareil** → contraires à R1.
- ZeroTier Free explicitement non commercial (https://docs.zerotier.com/pricing,
  https://www.zerotier.com/pricing). NetBird Free 5 utilisateurs/100 machines
  (https://docs.netbird.io/manage/settings/plans-and-billing), serveur passé en AGPL-3 à
  v0.53 (https://netbird.io/knowledge-hub/netbird-agpl-announcement) ; son proxy inverse
  public (v0.65) ne garantit pas la terminaison TLS chez le cabinet (non vérifié). Headscale :
  pas de Funnel (https://github.com/juanfont/headscale/issues/1040).

### 4.7 WebRTC pair-à-pair (option « sans relais de contenu »)
- Principe : l'appareil distant ouvre une **application web statique** (HTTPS, hébergée
  gratuitement, ex. pages Codeberg/GitHub ou le serveur communautaire) ; un **serveur de
  signalisation** (WebSocket, quelques Ko par session) met en relation navigateur et PC ; une
  **DataChannel** DTLS transporte l'API ; le service worker de la page traduit `fetch()` en
  messages DataChannel.
- Bout en bout : DTLS entre navigateur et PC. **L'empreinte DTLS du PC est incluse dans le QR
  d'appairage** (§10.3) et vérifiée par le navigateur → même un opérateur de signalisation
  malveillant ne peut pas s'interposer. Point de confiance restant : le code JS de
  l'application statique (l'hébergeur pourrait servir un JS modifié) — même niveau de
  confiance que l'opérateur DNS de l'option 12.
- NAT : connexion directe dans la majorité des cas ; derrière NAT symétrique/CGNAT mobile, un
  **TURN** est nécessaire. Gratuits : STUN Cloudflare « free and unlimited », TURN Cloudflare
  « first 1,000 GB each month is free » puis 0,05 $/Go (https://developers.cloudflare.com/realtime/turn/faq/),
  Metered Open Relay 20 Go/mois plafonné, compte requis, « not suitable for production »
  (https://www.metered.ca/tools/openrelay/). Le TURN ne voit que du DTLS chiffré.
  Ces comptes seraient ceux **du projet**, pas des cabinets — dépendance à un tiers
  néanmoins ; un `coturn` sur le serveur communautaire est l'alternative.
- Bibliothèques Node : `werift` (TypeScript pur, MIT) ou `node-datachannel` (MPL-2.0,
  compatible AGPL, binaire natif par OS).
- Risques : complexité très élevée (proxy HTTP complet sur DataChannel, cookies `HttpOnly`
  à réinventer, téléchargements d'exports, reconnexions), comportement des navigateurs mobiles
  en arrière-plan, débogage difficile ; mais charge serveur quasi nulle.

### 4.8 Relais communautaire SNI passthrough (option « tunnel maison »)
- Principe : un serveur public `relais.<domaine-du-projet>` écoute en 443 et lit **uniquement
  le SNI** du ClientHello TLS, puis relaie le flux chiffré, sans le déchiffrer, vers le tunnel
  sortant (WebSocket/TLS ou TCP multiplexé) ouvert par le PC du cabinet identifié par
  `<id-aléatoire>.c.<domaine-du-projet>`. Architecture identique à Funnel, mais opérée par le
  projet ou une association.
- **Certificats** (deux variantes) :
  1. *Let's Encrypt DNS-01 (recommandé)* : le PC génère sa clé et son CSR, demande un
     certificat pour son sous-domaine ; le défi `_acme-challenge.<id>.c.<domaine>` est publié
     via une API restreinte du relais (style `acme-dns`, MIT : chaque cabinet ne peut écrire
     que son propre enregistrement TXT). Client ACME en Node : `acme-client` (MIT).
     **La clé privée ne quitte jamais le PC.** Limites Let's Encrypt : 50 certificats
     nouveaux par domaine enregistré et par 7 jours, renouvellements via ARI exemptés
     (https://letsencrypt.org/docs/rate-limits/) → au-delà de ~50 nouveaux cabinets/semaine,
     inscrire le domaine à la **Public Suffix List** (gratuit, chaque sous-domaine devient
     « domaine enregistré ») ou demander une hausse de limite.
  2. *Auto-signé + épinglage* : rejeté — les navigateurs n'acceptent pas l'épinglage d'un
     certificat arbitraire sans avertissement, et caméra/service worker exigent un contexte
     sécurisé reconnu.
- **Confiance résiduelle** : l'opérateur contrôlant le DNS pourrait techniquement faire
  émettre un certificat pour un sous-domaine et s'interposer (même risque qu'avec Tailscale
  pour `ts.net`). Atténuations : journaux Certificate Transparency surveillés par le logiciel
  lui-même (alerte si un certificat inconnu apparaît pour son nom), code du relais publié,
  possibilité pour un cabinet/intégrateur d'**auto-héberger son relais** (même code).
- **Logiciel serveur** : réutiliser `frps` (frp, Apache-2.0 : proxy `https` routé par SNI sans
  déchiffrement, greffon serveur HTTP pour authentifier chaque cabinet et restreindre son
  sous-domaine) ou écrire un relais Node ~300 lignes. Côté cabinet : client Node intégré
  (préférable : pas de binaire tiers) ou `frpc` embarqué (~15 Mo/OS). `rathole` (Apache-2.0)
  et `bore` (MIT) n'ont pas de routage SNI multi-clients natif → moins adaptés.
- **Coût / charge** (estimation) : VPS 2 vCPU/4 Go ~4–6 €/mois avec 20 To de trafic inclus
  chez les hébergeurs européens courants, domaine ~12 €/an. Usage attendu faible (quelques
  dizaines de Mo/mois par cabinet) : 1 000 cabinets ≈ 1 000 connexions TCP inactives et
  < 100 Go/mois → un seul petit VPS suffit ; prévoir un 2e VPS (autre hébergeur) et une
  page d'état pour la disponibilité.
- **Action admin** : clic « Activer » ; le logiciel s'inscrit auprès du relais (jeton
  d'inscription aléatoire, aucun compte, aucun e-mail obligatoire) et affiche l'URL.
- **Responsabilités (à valider juridiquement)** :
  - RGPD : le relais traite IP et horodatages des connexions (données personnelles des
    praticiens) → mentions d'information, durée de conservation minimale, registre de
    traitement ; contenu inaccessible (TLS de bout en bout) donc pas de donnée de santé ni
    d'identifiant en clair → HDS non applicable.
  - Statut d'intermédiaire technique (simple transport, règlement DSA art. 4 / LCEN) et
    éventuelles obligations de conservation des données de connexion : à faire vérifier.
  - Abus : un logiciel AGPL modifié pourrait servir du hameçonnage sur un sous-domaine du
    projet → limite d'inscriptions par IP, contact abus, révocation d'un sous-domaine,
    sous-domaines aléatoires (non devinables, mais visibles dans les journaux CT).
  - Pérennité : repose sur l'auteur/l'association (financement, astreinte, renouvellement du
    domaine). Prévoir une **association loi 1901** ou un hébergeur associatif (type CHATONS)
    et documenter la procédure de reprise.

### 4.9 UPnP / IPv6 — viole R3, à titre informatif
- Le logiciel demanderait à la box l'ouverture automatique d'un port (UPnP-IGD, NAT-PMP/PCP),
  publierait un nom via un DNS dynamique gratuit (DuckDNS, dynv6) et obtiendrait un
  certificat Let's Encrypt (HTTP-01/TLS-ALPN-01, ou certificat d'IP de 6 jours disponible
  depuis le 15/01/2026 : https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability).
- Bout en bout et gratuit, aucun tiers de transport, mais : **contraire à « aucun port »**,
  PC du cabinet directement exposé aux balayages Internet, échec fréquent (UPnP désactivé,
  CGNAT des offres 4G/5G et de certaines offres fibre en IPv4 partagée, pare-feu IPv6 entrant
  des box activé par défaut). Ne pas proposer par défaut.

## 5. Recommandations classées (sans trancher)

Seules deux familles satisfont **simultanément** R1 à R5 : le relais communautaire (4.8) et
le WebRTC épinglé (4.7). Toutes les offres gratuites de fournisseurs tiers violent au moins
une exigence (usage pro interdit, TLS terminé chez le fournisseur, client à installer, ou
limites rédhibitoires).

### Recommandation 1 — Relais communautaire SNI passthrough + Let's Encrypt DNS-01
- **Pour** : respecte R1–R6 ; architecture identique à Funnel déjà conçue en §10.2 (seul
  le `RemoteProvider` change) ; aucun compte pour le cabinet ; code libre, auto-hébergeable
  par un intégrateur ; complexité maîtrisée (client tunnel + ACME en Node).
- **Contre** : l'auteur ou une association devient **opérateur d'un service** (~70–90 €/an,
  disponibilité, sécurité du VPS, abus, RGPD sur les métadonnées, continuité si l'auteur
  arrête) ; confiance résiduelle envers l'opérateur DNS (atténuée par la surveillance CT).

### Recommandation 2 — WebRTC pair-à-pair avec empreinte DTLS épinglée par QR
- **Pour** : meilleure confidentialité (aucun relais de contenu dans la plupart des cas, MITM
  impossible même pour l'opérateur de signalisation), charge serveur quasi nulle, aucun
  certificat à gérer par cabinet.
- **Contre** : complexité de développement et de test **très élevée** (API HTTP à
  transporter sur DataChannel), fiabilité variable sur mobile ; nécessite tout de même une
  page statique, une signalisation et un TURN de secours (gratuits mais dépendants d'un
  tiers ou d'un serveur communautaire) ; confiance dans le JS servi par l'hébergeur statique.
  Pourrait devenir une V2 du transport une fois la recommandation 1 en place.

### Recommandation 3 — Fournisseur tiers en assumant un écart, en option seulement
- **Tailscale Funnel avec offre Standard payante** (8 $/utilisateur/mois) pour les cabinets
  ou intégrateurs qui l'acceptent, ou **Cloudflare Tunnel gratuit** en acceptant que
  Cloudflare voie le trafic et qu'un domaine soit acheté.
- **Pour** : aucun service à opérer par le projet ; infrastructure robuste ; code §10 en
  grande partie existant pour Funnel.
- **Contre** : viole R5 (Tailscale) ou R4 + R5 (Cloudflare) ; dépendance aux conditions
  commerciales d'un tiers. À garder comme **fournisseurs alternatifs** derrière
  `RemoteProvider`, pas comme solution par défaut.

### Points à décider par le client
1. Le projet (ou une association à créer) accepte-t-il d'**opérer un relais** et d'en
   supporter le coût (~100 €/an) et la responsabilité ? Si non, aucune option ne respecte
   toutes les exigences.
2. Accepte-t-on la confiance résiduelle envers l'opérateur du domaine (recommandation 1) ou
   préfère-t-on investir dans la complexité du WebRTC (recommandation 2) ?
3. Souhaite-t-on proposer en option un fournisseur tiers (recommandation 3) pour les
   cabinets prêts à payer ou à renoncer au bout en bout ?
4. Faire valider par un juriste le statut d'intermédiaire technique et les obligations RGPD
   de l'opérateur du relais.

## 6. Sources (extraits consultés le 28/11/2026)

| Sujet | URL |
|---|---|
| Tailscale — FAQ tarifs (non commercial) | https://tailscale.com/pricing/faq |
| Tailscale — offres | https://tailscale.com/plans/ |
| Tailscale — refonte tarifaire 04/2026 | https://tailscale.com/blog/pricing-v4 |
| Tailscale — CGU | https://tailscale.com/legal/terms |
| Tailscale — Funnel | https://tailscale.com/kb/1223/funnel |
| Headscale — demande Funnel | https://github.com/juanfont/headscale/issues/1040 |
| Cloudflare — Quick Tunnels | https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/ |
| Cloudflare — Quick Tunnels protégés (02/10/2026) | https://developers.cloudflare.com/changelog/post/2026-10-02-protected-quick-tunnels/ |
| Cloudflare — offre Zero Trust | https://www.cloudflare.com/plans/sase-zero-trust.md |
| Cloudflare — CGU Self-Serve | https://www.cloudflare.com/terms/ |
| Cloudflare — TURN tarifs | https://developers.cloudflare.com/realtime/turn/faq/ |
| ngrok — limites gratuites | https://ngrok.com/docs/pricing-limits/free-plan-limits |
| ngrok — endpoints TLS | https://ngrok.com/docs/endpoints/tls |
| ngrok — licences | https://ngrok.com/docs/guides/licensing/ |
| Pinggy | https://pinggy.io/ · https://freetier.co/directory/products/pinggy (secondaire) |
| localtunnel (état) | https://tailscale.com/learn/ngrok-alternatives (secondaire) |
| bore | https://dev.co/devops/open-source/bore (secondaire) |
| zrok — tarifs / limites | https://zrok.io/pricing · https://netfoundry.io/docs/zrok/myzrok/service-limits |
| zrok — terminaison TLS publique | https://openziti.discourse.group/t/e2e-tls-termination/4611 |
| NetBird — offres / licence | https://docs.netbird.io/manage/settings/plans-and-billing · https://netbird.io/knowledge-hub/netbird-agpl-announcement |
| ZeroTier — tarifs | https://docs.zerotier.com/pricing · https://www.zerotier.com/pricing |
| Metered Open Relay | https://www.metered.ca/tools/openrelay/ |
| Let's Encrypt — limites | https://letsencrypt.org/docs/rate-limits/ |
| Let's Encrypt — certificats IP / 6 jours | https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability |
| frp | https://github.com/fatedier/frp |
| rathole | https://github.com/rapiz1/rathole |
