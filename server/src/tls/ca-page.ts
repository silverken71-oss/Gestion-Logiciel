/**
 * Page « Installer le certificat » (§5.9) : téléchargement de la CA locale (`/ca.crt`) et pas à
 * pas Windows / macOS / iPhone-iPad / Android. Servie sur HTTP (port 8080) ET HTTPS ; aucun script
 * ni style en ligne (CSP stricte) : la feuille de style est un fichier séparé.
 */
import { Buffer } from 'node:buffer';
import { makeStaticFile, type StaticSite } from '../http/static.js';

export const CA_CERT_PATH = '/ca.crt';
export const CA_PAGE_PATH = '/certificat.html';
export const CA_CSS_PATH = '/certificat.css';

export interface CaDownload {
  pem: string;
  fingerprintSha256: string;
}

const CSS = `body{font:18px/1.5 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#111}
h1{font-size:1.6rem}h2{font-size:1.2rem;margin-top:2rem}
.bouton{display:inline-block;padding:.9rem 1.4rem;background:#1d4ed8;color:#fff;border-radius:.5rem;text-decoration:none;font-weight:700;min-height:48px}
code{background:#eef2f7;padding:.1rem .35rem;border-radius:.25rem;word-break:break-all}
.note{border-left:4px solid #854d0e;background:#fef9c3;padding:.6rem 1rem}
`;

function page(ca: CaDownload, continueUrl: string): string {
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Installer le certificat - Gestion des stocks</title>
<link rel="stylesheet" href="${CA_CSS_PATH}">
</head>
<body>
<h1>Installer le certificat de votre cabinet</h1>
<p>Ce certificat permet à votre navigateur de reconnaître le logiciel comme sûr.
Il n'est valable que pour les ordinateurs de votre cabinet, jamais pour Internet.
À faire <strong>une seule fois par appareil</strong>.</p>
<p><a class="bouton" href="${CA_CERT_PATH}" download="gestion-stock-ca.crt">Télécharger le certificat</a></p>
<p class="note">Vérification : l'empreinte affichée dans le logiciel (Paramètres &gt; Système)
doit être identique à celle-ci :<br><code>${ca.fingerprintSha256}</code></p>

<h2>Windows</h2>
<ol>
<li>Double-cliquez sur le fichier <code>gestion-stock-ca.crt</code> téléchargé.</li>
<li>Cliquez sur « Installer le certificat… », puis choisissez « Ordinateur local » (acceptez la demande d'autorisation).</li>
<li>Choisissez « Placer tous les certificats dans le magasin suivant », cliquez sur « Parcourir » et sélectionnez « Autorités de certification racines de confiance ».</li>
<li>Terminez, puis fermez et rouvrez le navigateur. Firefox : Paramètres &gt; Certificats &gt; Afficher les certificats &gt; Autorités &gt; Importer.</li>
</ol>

<h2>Mac</h2>
<ol>
<li>Double-cliquez sur le fichier : « Trousseaux d'accès » s'ouvre. Choisissez le trousseau « Système ».</li>
<li>Double-cliquez sur « Gestion des stocks - CA locale », ouvrez « Se fier » et choisissez « Toujours approuver ».</li>
<li>Fermez la fenêtre et saisissez votre mot de passe Mac pour valider.</li>
</ol>

<h2>iPhone et iPad</h2>
<ol>
<li>Ouvrez cette page avec Safari et touchez « Télécharger le certificat », puis « Autoriser ».</li>
<li>Réglages &gt; « Profil téléchargé » &gt; Installer.</li>
<li>Réglages &gt; Général &gt; Informations &gt; Réglages du certificat de confiance : activez « Gestion des stocks - CA locale ».</li>
</ol>

<h2>Téléphone ou tablette Android</h2>
<ol>
<li>Téléchargez le certificat avec Chrome.</li>
<li>Paramètres &gt; Sécurité (ou « Sécurité et confidentialité ») &gt; Plus de paramètres &gt; Chiffrement et identifiants &gt; Installer un certificat &gt; « Certificat CA ».</li>
<li>Confirmez « Installer quand même » et choisissez le fichier téléchargé.</li>
</ol>

<p><a class="bouton" href="${continueUrl}">Ouvrir le logiciel</a></p>
</body>
</html>
`;
}

/** Fichiers virtuels de téléchargement de la CA (même table sur HTTP et HTTPS). */
export function caDownloadSite(ca: CaDownload | null, continueUrl: string): StaticSite {
  if (!ca) return () => null;
  const files = new Map([
    [
      CA_CERT_PATH,
      makeStaticFile(Buffer.from(ca.pem, 'utf8'), 'application/x-x509-ca-cert', 'no-cache'),
    ],
    [
      CA_PAGE_PATH,
      makeStaticFile(Buffer.from(page(ca, continueUrl), 'utf8'), 'text/html; charset=utf-8'),
    ],
    [CA_CSS_PATH, makeStaticFile(Buffer.from(CSS, 'utf8'), 'text/css; charset=utf-8')],
  ]);
  return (pathname) => files.get(pathname) ?? null;
}
