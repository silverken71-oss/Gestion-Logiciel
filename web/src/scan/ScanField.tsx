import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';
import { parseBarcode } from '@gestion-stock/shared/barcode';
import type { ParsedBarcode, BarcodeWarning } from '@gestion-stock/shared/barcode';
import styles from './ScanField.module.css';
import { FEEDBACK_VISIBLE_MS, scanFeedback } from './feedback.js';
import { GS } from './wedge-detector.js';

export interface ScanFieldProps {
  /** Appelé avec le résultat analysé ; `raw` est la lecture brute (à envoyer à `/scan/resolve`). */
  onScan: (result: { raw: string; parsed: ParsedBarcode; warnings: BarcodeWarning[] }) => void;
  label?: string;
  autoFocus?: boolean;
}

type Status = { kind: 'ok' | 'warning' | 'error'; text: string } | null;

/**
 * Champ de scan : autofocus, accepte douchette (Entrée), saisie manuelle et Ctrl+] (GS).
 * Retour visuel (couleur + icône + texte, `role="status"`) et sonore.
 */
export function ScanField({
  onScan,
  label = 'Scanner un code-barres',
  autoFocus = true,
}: ScanFieldProps): ReactElement {
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState('');
  const [status, setStatus] = useState<Status>(null);

  useEffect(() => {
    if (status === null) return;
    const t = setTimeout(() => {
      setStatus(null);
    }, FEEDBACK_VISIBLE_MS);
    return () => {
      clearTimeout(t);
    };
  }, [status]);

  const submit = (raw: string): void => {
    setValue('');
    if (raw.trim() === '') return;
    const r = parseBarcode(raw);
    if (!r.ok) {
      scanFeedback('error');
      setStatus({
        kind: 'error',
        text: 'Code illisible ou invalide. Rescannez ou saisissez-le à la main.',
      });
    } else if (r.warnings.length > 0) {
      scanFeedback('warning');
      setStatus({ kind: 'warning', text: 'Lecture à vérifier : contrôlez le lot et la date.' });
      onScan({ raw, parsed: r.parsed, warnings: r.warnings });
    } else {
      scanFeedback('ok');
      setStatus({ kind: 'ok', text: 'Code lu.' });
      onScan({ raw, parsed: r.parsed, warnings: [] });
    }
    input.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit(e.currentTarget.value);
    } else if (e.ctrlKey && e.key === ']') {
      e.preventDefault();
      setValue((v) => v + GS);
    }
  };

  const icon = status?.kind === 'ok' ? '✓' : status?.kind === 'warning' ? '▲' : '✕';
  return (
    <div className={styles.wrap}>
      <label htmlFor={inputId} className={styles.label}>
        {label}
      </label>
      <input
        id={inputId}
        ref={input}
        className={styles.input}
        data-scan-field=""
        type="text"
        inputMode="text"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={256}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
        }}
        onKeyDown={onKeyDown}
        aria-describedby={`${inputId}-status`}
      />
      <p
        id={`${inputId}-status`}
        role="status"
        aria-live="polite"
        data-kind={status?.kind}
        className={styles.status}
      >
        {status ? `${icon} ${status.text}` : ''}
      </p>
    </div>
  );
}
