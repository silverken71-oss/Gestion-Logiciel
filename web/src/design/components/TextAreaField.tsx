import { useId, type ReactElement, type Ref, type TextareaHTMLAttributes } from 'react';
import { Icon } from '../icons/Icon.js';
import { FieldShell, type FieldBaseProps } from './FieldShell.js';
import styles from './Field.module.css';

export interface TextAreaFieldProps
  extends
    FieldBaseProps,
    Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'required' | 'className' | 'value'> {
  value: string;
  maxLength?: number;
  /** Note libre (EF-92) : affiche l'avertissement « aucune information patient ». */
  patientWarning?: boolean;
  ref?: Ref<HTMLTextAreaElement>;
}

export const PATIENT_WARNING = 'Ne saisissez aucun nom ni aucune information sur un patient.';

/** Zone de texte avec compteur de caractères (et avertissement patient pour les notes). */
export function TextAreaField({
  label,
  hint,
  error,
  required,
  id,
  className,
  value,
  maxLength,
  patientWarning = false,
  ref,
  ...textarea
}: TextAreaFieldProps): ReactElement {
  const counterId = `c${useId()}`;
  const warningId = `w${useId()}`;
  const remaining = maxLength != null ? maxLength - value.length : null;
  return (
    <FieldShell
      label={label}
      hint={hint}
      error={error}
      required={required}
      id={id}
      className={className}
      extraDescribedBy={[patientWarning ? warningId : '', remaining != null ? counterId : '']
        .filter(Boolean)
        .join(' ')}
      after={
        remaining != null && (
          <p id={counterId} className={styles.counter}>
            {remaining} caractère{Math.abs(remaining) > 1 ? 's' : ''} restant
            {Math.abs(remaining) > 1 ? 's' : ''}
          </p>
        )
      }
    >
      {(control) => (
        <>
          {patientWarning && (
            <p id={warningId} className={styles.warning}>
              <Icon name="shield" size={20} />
              {PATIENT_WARNING}
            </p>
          )}
          <textarea
            ref={ref}
            {...textarea}
            {...control}
            value={value}
            maxLength={maxLength}
            required={required}
            className={`${styles.input} ${styles.textarea}`}
          />
        </>
      )}
    </FieldShell>
  );
}
