/** SMTP factice en mémoire (§8) : enregistre les messages, simule une panne réseau à la demande. */
import type { MailMessage, MailSender, SmtpConfig } from '../../src/modules/email/transport.js';

export interface FakeSmtp {
  sender: MailSender;
  /** Messages « remis » (après succès). */
  sent: { config: SmtpConfig; message: MailMessage }[];
  /** Nombre total d'appels (succès + échecs) : 0 = aucun paquet SMTP. */
  calls: number;
  /** Erreur levée à chaque envoi tant qu'elle est définie (ex. pas d'Internet). */
  failWith: Error | null;
}

export function createFakeSmtp(): FakeSmtp {
  const smtp: FakeSmtp = {
    sent: [],
    calls: 0,
    failWith: null,
    sender: (config, message) => {
      smtp.calls++;
      if (smtp.failWith) return Promise.reject(smtp.failWith);
      smtp.sent.push({ config, message });
      return Promise.resolve();
    },
  };
  return smtp;
}
