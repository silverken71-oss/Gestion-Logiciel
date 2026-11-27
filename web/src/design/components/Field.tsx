import { useState, type InputHTMLAttributes, type ReactElement, type Ref } from 'react';
import { Button } from './Button.js';
import { FieldShell, type FieldBaseProps } from './FieldShell.js';
import styles from './Field.module.css';

type NativeInput = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'required' | 'className' | 'type' | 'children'
>;

export interface FieldProps extends FieldBaseProps, NativeInput {
  type?: 'text' | 'password' | 'email' | 'search' | 'tel' | 'url';
  /** Mot de passe : bouton « Afficher » (collage et gestionnaires autorisés, WCAG 3.3.8). */
  revealable?: boolean;
  ref?: Ref<HTMLInputElement>;
}

/** Champ texte avec libellé visible, aide et erreur reliées (§7). */
export function Field({
  label,
  hint,
  error,
  required,
  id,
  className,
  type = 'text',
  revealable = false,
  ref,
  ...input
}: FieldProps): ReactElement {
  const [revealed, setRevealed] = useState(false);
  const effectiveType = type === 'password' && revealed ? 'text' : type;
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
          <input
            ref={ref}
            {...input}
            {...control}
            type={effectiveType}
            required={required}
            className={styles.input}
            {...(type === 'password' ? { spellCheck: false, autoCapitalize: 'none' } : {})}
          />
          {type === 'password' && revealable && (
            <Button
              variant="secondary"
              icon={revealed ? 'eye-off' : 'eye'}
              aria-controls={control.id}
              onClick={() => setRevealed((r) => !r)}
            >
              {revealed ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
            </Button>
          )}
        </div>
      )}
    </FieldShell>
  );
}
