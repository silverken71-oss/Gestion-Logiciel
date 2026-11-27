import { useId, type ReactElement, type ReactNode } from 'react';
import { Icon } from '../icons/Icon.js';
import styles from './Field.module.css';

/** Propriétés communes à tous les champs : libellé visible, aide, erreur reliée. */
export interface FieldBaseProps {
  label: ReactNode;
  /** Aide courte affichée sous le libellé (reliée par `aria-describedby`). */
  hint?: ReactNode;
  /** Message d'erreur : dit quoi faire (« Saisissez au moins 12 caractères »). */
  error?: string | null;
  required?: boolean;
  /** Identifiant imposé (sinon généré). */
  id?: string;
  className?: string;
}

export interface ControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  'aria-required'?: true;
}

interface FieldShellProps extends FieldBaseProps {
  children: (control: ControlProps) => ReactNode;
  /** Contenu ajouté après l'erreur (compteur, avertissement). */
  after?: ReactNode;
  /** Identifiants supplémentaires à relier (compteur…). */
  extraDescribedBy?: string;
}

/**
 * Enveloppe accessible d'un champ : `<label for>`, aide et erreur reliées au contrôle,
 * mention « obligatoire » en texte (pas seulement un astérisque).
 */
export function FieldShell({
  label,
  hint,
  error,
  required,
  id,
  className,
  children,
  after,
  extraDescribedBy,
}: FieldShellProps): ReactElement {
  const autoId = useId();
  const controlId = id ?? `f${autoId}`;
  const hintId = hint ? `${controlId}-aide` : undefined;
  const errorId = error ? `${controlId}-erreur` : undefined;
  const describedBy = [errorId, hintId, extraDescribedBy].filter(Boolean).join(' ') || undefined;
  return (
    <div className={className ? `${styles.field} ${className}` : styles.field}>
      <label htmlFor={controlId} className={styles.label}>
        {label}
        {required && <span className={styles.required}> (obligatoire)</span>}
      </label>
      {hint && (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      )}
      {children({
        id: controlId,
        ...(describedBy ? { 'aria-describedby': describedBy } : {}),
        ...(error ? { 'aria-invalid': true as const } : {}),
        ...(required ? { 'aria-required': true as const } : {}),
      })}
      {error && (
        <p id={errorId} className={styles.error}>
          <Icon name="octagon" size={20} />
          <span>
            <span className="visually-hidden">Erreur : </span>
            {error}
          </span>
        </p>
      )}
      {after}
    </div>
  );
}
