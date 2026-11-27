import type { ReactElement } from 'react';
import { Icon } from '../icons/Icon.js';
import { cx } from './cx.js';
import styles from './Stepper.module.css';

export interface StepperProps {
  steps: readonly string[];
  /** Index de l'étape en cours (0 = première). */
  current: number;
  label?: string;
}

/** Indicateur d'étapes d'un assistant ; l'étape en cours porte `aria-current="step"`. */
export function Stepper({ steps, current, label = 'Étapes' }: StepperProps): ReactElement {
  return (
    <nav aria-label={label}>
      <p className={styles.summary}>
        Étape {current + 1} sur {steps.length} : {steps[current]}
      </p>
      <ol className={styles.stepper}>
        {steps.map((step, i) => {
          const state = i < current ? 'done' : i === current ? 'current' : 'todo';
          return (
            <li
              key={step}
              className={cx(styles.step, state !== 'todo' && styles[state])}
              aria-current={state === 'current' ? 'step' : undefined}
            >
              <span className={styles.marker} aria-hidden="true">
                {state === 'done' ? <Icon name="check" size={18} /> : i + 1}
              </span>
              <span className={styles.label}>
                {step}
                {state === 'done' && <span className="visually-hidden"> (terminée)</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
