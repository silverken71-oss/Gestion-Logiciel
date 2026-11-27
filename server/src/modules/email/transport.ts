/**
 * Transport SMTP (nodemailer). Seule sortie réseau du logiciel (§1.1).
 * TLS implicite ou STARTTLS OBLIGATOIRE, vérification du certificat toujours active, délai 20 s.
 * Injectable : les tests fournissent un `MailSender` en mémoire.
 */
import nodemailer from 'nodemailer';
import type { SmtpSecurity } from '@gestion-stock/shared';

export interface SmtpConfig {
  host: string;
  port: number;
  security: SmtpSecurity;
  username: string;
  /** Déchiffré au dernier moment ; jamais journalisé. */
  password: string | null;
}

export interface MailMessage {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
}

export type MailSender = (config: SmtpConfig, message: MailMessage) => Promise<void>;

const TIMEOUT_MS = 20_000;

export const nodemailerSender: MailSender = async (config, message) => {
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.security === 'tls',
    requireTLS: config.security === 'starttls',
    ignoreTLS: false,
    auth: config.username ? { user: config.username, pass: config.password ?? '' } : undefined,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  try {
    await transport.sendMail({
      from: message.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  } finally {
    transport.close();
  }
};

/** Message d'erreur lisible, sans secret ni retour à la ligne, ≤ 300 caractères. */
export function sanitizeSmtpError(err: unknown, secrets: readonly (string | null)[] = []): string {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  const raw = err instanceof Error ? err.message : String(err);
  let msg: string;
  if (code === 'EAUTH') msg = 'Authentification SMTP refusée (identifiant ou mot de passe).';
  else if (['ENOTFOUND', 'EDNS'].includes(code)) msg = 'Serveur SMTP introuvable (nom ou réseau).';
  else if (['ECONNREFUSED', 'ECONNECTION', 'ESOCKET', 'ECONNRESET'].includes(code))
    msg = 'Connexion au serveur SMTP impossible.';
  else if (['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ETIMEOUT'].includes(code))
    msg = 'Délai dépassé lors de la connexion au serveur SMTP.';
  else if (code === 'ETLS' || /certificate|tls|ssl/i.test(raw))
    msg = `Échec TLS (certificat ou chiffrement) : ${raw}`;
  else msg = `Échec de l'envoi : ${raw}`;
  for (const s of secrets) if (s && s.length >= 3) msg = msg.split(s).join('[MASQUÉ]');
  // eslint-disable-next-line no-control-regex
  msg = msg.replace(/[\u0000-\u001F\u007F-\u009F]+/g, ' ').trim();
  return msg.length > 300 ? `${msg.slice(0, 297)}...` : msg;
}
