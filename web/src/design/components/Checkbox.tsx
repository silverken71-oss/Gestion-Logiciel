import { useId, type InputHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import styles from './Field.module.css';

export interface CheckboxProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'className' | 'children'
> {
  label: ReactNode;
  hint?: ReactNode;
}

/** Case à cocher : toute la ligne (libellé compris) est cliquable, cible ≥ 44 px. */
export function Checkbox({ label, hint, id, ...input }: CheckboxProps): ReactElement {
  const autoId = useId();
  const inputId = id ?? `cb${autoId}`;
  const hintId = hint ? `${inputId}-aide` : undefined;
  return (
    <div className={styles.field}>
      <label htmlFor={inputId} className={styles.checkRow}>
        <input
          {...input}
          id={inputId}
          type="checkbox"
          className={styles.checkbox}
          aria-describedby={hintId}
        />
        <span>
          <span className={styles.label}>{label}</span>
          {hint && (
            <span id={hintId} className={styles.hint}>
              <br />
              {hint}
            </span>
          )}
        </span>
      </label>
    </div>
  );
}

export interface RadioOption<V extends string> {
  value: V;
  label: ReactNode;
  hint?: ReactNode;
}

export interface RadioGroupProps<V extends string> {
  legend: ReactNode;
  name: string;
  value: V;
  options: ReadonlyArray<RadioOption<V>>;
  onChange: (value: V) => void;
}

/** Groupe de boutons radio dans un `fieldset` avec légende visible. */
export function RadioGroup<V extends string>({
  legend,
  name,
  value,
  options,
  onChange,
}: RadioGroupProps<V>): ReactElement {
  const baseId = useId();
  return (
    <fieldset className={styles.fieldset}>
      <legend className={styles.legend}>{legend}</legend>
      {options.map((o, i) => {
        const optId = `${baseId}-${i}`;
        return (
          <label key={o.value} htmlFor={optId} className={styles.checkRow}>
            <input
              id={optId}
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className={styles.checkbox}
            />
            <span>
              {o.label}
              {o.hint && (
                <>
                  <br />
                  <span className={styles.hint}>{o.hint}</span>
                </>
              )}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
