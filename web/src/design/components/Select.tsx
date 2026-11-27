import type { ReactElement, Ref, SelectHTMLAttributes } from 'react';
import { Icon } from '../icons/Icon.js';
import { FieldShell, type FieldBaseProps } from './FieldShell.js';
import styles from './Field.module.css';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps
  extends
    FieldBaseProps,
    Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'required' | 'className' | 'children'> {
  options: readonly SelectOption[];
  /** Première option vide (« Choisir… ») ; absente si la valeur est imposée. */
  placeholder?: string;
  ref?: Ref<HTMLSelectElement>;
}

/** Liste déroulante native (clavier et lecteurs d'écran fiables partout). */
export function Select({
  label,
  hint,
  error,
  required,
  id,
  className,
  options,
  placeholder,
  ref,
  ...select
}: SelectProps): ReactElement {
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
        <div className={styles.selectWrap}>
          <select
            ref={ref}
            {...select}
            {...control}
            required={required}
            className={`${styles.input} ${styles.select}`}
          >
            {placeholder !== undefined && <option value="">{placeholder}</option>}
            {options.map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>
                {o.label}
              </option>
            ))}
          </select>
          <Icon name="chevron-down" size={20} />
        </div>
      )}
    </FieldShell>
  );
}
