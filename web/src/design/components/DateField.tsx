import { useEffect, useState, type ReactElement, type Ref } from 'react';
import { formatDate, maskDateInput, parseFrenchDate } from '../../i18n/format.js';
import { FieldShell, type FieldBaseProps } from './FieldShell.js';
import styles from './Field.module.css';

export interface DateFieldProps extends FieldBaseProps {
  /** Date ISO `YYYY-MM-DD` ou `null`. */
  value: string | null;
  onChange: (value: string | null) => void;
  disabled?: boolean;
  name?: string;
  autoFocus?: boolean;
  ref?: Ref<HTMLInputElement>;
}

const INVALID = 'Date inconnue : saisissez-la au format JJ/MM/AAAA, par exemple 05/03/2027.';

/**
 * Date française JJ/MM/AAAA saisie au clavier (barres insérées automatiquement) ;
 * renvoie une date ISO réelle ou `null`. Plus fiable et homogène que `type="date"`.
 */
export function DateField({
  label,
  hint = 'Format : JJ/MM/AAAA',
  error,
  required,
  id,
  className,
  value,
  onChange,
  disabled,
  name,
  autoFocus,
  ref,
}: DateFieldProps): ReactElement {
  const [text, setText] = useState(formatDate(value));
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setText((t) => (parseFrenchDate(t) === value ? t : formatDate(value)));
  }, [value]);

  const handleChange = (raw: string): void => {
    const masked = maskDateInput(raw);
    setText(masked);
    const iso = parseFrenchDate(masked);
    if (iso) setInvalid(false);
    onChange(iso);
  };
  return (
    <FieldShell
      label={label}
      hint={hint}
      error={error ?? (invalid ? INVALID : null)}
      required={required}
      id={id}
      className={className}
    >
      {(control) => (
        <input
          ref={ref}
          {...control}
          name={name}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="JJ/MM/AAAA"
          maxLength={10}
          autoFocus={autoFocus}
          required={required}
          disabled={disabled}
          className={`${styles.input} ${styles.date}`}
          value={text}
          onChange={(e) => handleChange(e.target.value)}
          onBlur={() => setInvalid(text.trim() !== '' && parseFrenchDate(text) === null)}
        />
      )}
    </FieldShell>
  );
}
