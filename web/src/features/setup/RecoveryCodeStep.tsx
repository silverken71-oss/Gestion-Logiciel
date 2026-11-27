import { useState, type ReactElement } from 'react';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import styles from './SetupWizard.module.css';

export interface RecoveryCodeStepProps {
  code: string;
  onFinish: () => Promise<void>;
}

/**
 * Code de récupération des sauvegardes (§5.12) : affiché UNE seule fois, à noter ou imprimer.
 * Il n'est jamais conservé par le navigateur.
 */
export function RecoveryCodeStep({ code, onFinish }: RecoveryCodeStepProps): ReactElement {
  const [acknowledged, setAcknowledged] = useState(false);
  const [copied, setCopied] = useState<'ok' | 'ko' | null>(null);
  const [busy, setBusy] = useState(false);
  const [missingAck, setMissingAck] = useState(false);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied('ok');
    } catch {
      setCopied('ko');
    }
  };
  const finish = async (): Promise<void> => {
    if (!acknowledged) {
      setMissingAck(true);
      document.getElementById('setup-ack')?.focus();
      return;
    }
    setBusy(true);
    try {
      await onFinish();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Banner tone="success" title="Installation terminée">
        <p>Le compte administrateur et le cabinet sont créés.</p>
      </Banner>
      <p>
        Voici le <strong>code de récupération des sauvegardes</strong>. Il est indispensable pour
        restaurer une sauvegarde, par exemple sur un nouvel ordinateur après une panne.
      </p>
      <output className={styles.code} aria-label="Code de récupération">
        {code}
      </output>
      <Banner tone="warning" title="Ce code ne sera plus jamais affiché">
        <p>
          Imprimez-le ou recopiez-le, puis rangez-le en lieu sûr, hors de l’ordinateur (coffre,
          dossier administratif). Sans lui, les sauvegardes sont illisibles.
        </p>
      </Banner>
      <div className="cluster no-print">
        <Button variant="secondary" icon="print" onClick={() => window.print()}>
          Imprimer le code
        </Button>
        <Button variant="secondary" icon="copy" onClick={() => void copy()}>
          Copier le code
        </Button>
        <span role="status">
          {copied === 'ok' && 'Code copié.'}
          {copied === 'ko' && 'Copie impossible : recopiez le code à la main.'}
        </span>
      </div>
      <div className="no-print">
        <Checkbox
          id="setup-ack"
          label="J’ai imprimé ou noté le code de récupération et je l’ai rangé en lieu sûr"
          checked={acknowledged}
          onChange={(e) => {
            setAcknowledged(e.target.checked);
            if (e.target.checked) setMissingAck(false);
          }}
        />
        {missingAck && (
          <p role="alert" className="text-muted">
            Cochez la case ci-dessus pour confirmer que vous avez conservé le code.
          </p>
        )}
        <Button icon="check" isLoading={busy} onClick={() => void finish()}>
          Accéder au logiciel
        </Button>
      </div>
    </>
  );
}
