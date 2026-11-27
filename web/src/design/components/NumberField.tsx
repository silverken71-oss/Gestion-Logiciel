import { useEffect, useState, type ReactElement, type Ref } from 'react';
import { Button } from './Button.js';
import { FieldShell, type FieldBaseProps } from './FieldShell.js';
import styles from './Field.module.css';

export interface NumberFieldProps extends FieldBaseProps {
  /** Valeur entière ; `null` si le champ est vide. */
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Unité affichée après le champ (« boîtes »). */
  unit?: string;
  /** Boutons − / + de 48 px (gants, tablette). Défaut : oui. */
  steppers?: boolean;
  disabled?: boolean;
  name?: string;
  autoFocus?: boolean;
  ref?: Ref<HTMLInputElement>;
}

/** Entier saisi (`null` si vide, `undefined` si saisie incomplète ou invalide). */
function parseInteger(raw: string): number | null | undefined {
  const cleaned = raw.replace(/\s/g, '');
  if (cleaned === '') return null;
  return /^-?\d{1,15}$/.test(cleaned) ? Number(cleaned) : undefined;
}

const clamp = (n: number, min?: number, max?: number): number =>
  Math.min(max ?? Number.MAX_SAFE_INTEGER, Math.max(min ?? Number.MIN_SAFE_INTEGER, n));

/**
 * Quantité entière : champ texte `inputmode="numeric"` (pas de modification à la molette),
 * boutons − / + accessibles, bornes appliquées.
 */
export function NumberField({
  label,
  hint,
  error,
  required,
  id,
  className,
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
  steppers = true,
  disabled,
  name,
  autoFocus,
  ref,
}: NumberFieldProps): ReactElement {
  const [text, setText] = useState(value == null ? '' : String(value));
  // Resynchronise le texte si la valeur change de l'extérieur (sans écraser une saisie en cours).
  useEffect(() => {
    setText((t) => (parseInteger(t) === value ? t : value == null ? '' : String(value)));
  }, [value]);

  const commit = (raw: string): void => {
    setText(raw);
    const parsed = parseInteger(raw);
    if (parsed !== undefined) onChange(parsed);
  };
  const bump = (delta: number): void => {
    const next = clamp((value ?? 0) + delta, min, max);
    setText(String(next));
    onChange(next);
  };
  const labelText = typeof label === 'string' ? label : 'la valeur';
  return (
    <FieldShell
      label={label}
      hint={hint}
      error={error}
      required={required}
      id={id}
      className={className}
    >
      {(control) => (
        <div className={styles.control}>
          {steppers && (
            <Button
              variant="secondary"
              icon="minus"
              iconOnly
              disabled={disabled || (min != null && (value ?? 0) <= min)}
              onClick={() => bump(-step)}
            >
              {`Diminuer ${labelText}`}
            </Button>
          )}
          <input
            ref={ref}
            {...control}
            name={name}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            autoFocus={autoFocus}
            required={required}
            disabled={disabled}
            className={`${styles.input} ${styles.number}`}
            value={text}
            onChange={(e) => commit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                bump(step);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                bump(-step);
              }
            }}
          />
          {steppers && (
            <Button
              variant="secondary"
              icon="plus"
              iconOnly
              disabled={disabled || (max != null && (value ?? 0) >= max)}
              onClick={() => bump(step)}
            >
              {`Augmenter ${labelText}`}
            </Button>
          )}
          {unit && <span className={styles.unit}>{unit}</span>}
        </div>
      )}
    </FieldShell>
  );
}
