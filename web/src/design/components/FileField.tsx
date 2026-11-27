import type { ReactElement, Ref } from 'react';
import { FieldShell, type FieldBaseProps } from './FieldShell.js';
import styles from './Field.module.css';

export interface FileFieldProps extends FieldBaseProps {
  /** Types acceptés (`.csv`, `.gsbak`). */
  accept?: string;
  onChange: (file: File | null) => void;
  disabled?: boolean;
  ref?: Ref<HTMLInputElement>;
}

/** Choix d'un fichier (libellé visible, aide et erreur reliées). */
export function FileField({
  label,
  hint,
  error,
  required,
  id,
  className,
  accept,
  onChange,
  disabled,
  ref,
}: FileFieldProps): ReactElement {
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
        <input
          ref={ref}
          {...control}
          type="file"
          accept={accept}
          disabled={disabled}
          className={`${styles.input} ${styles.file}`}
          onChange={(e) => onChange(e.target.files?.[0] ?? null)}
        />
      )}
    </FieldShell>
  );
}
