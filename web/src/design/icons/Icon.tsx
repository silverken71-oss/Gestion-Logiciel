import type { ReactElement } from 'react';
import { ICON_PATHS, type IconName } from './paths.js';

export type { IconName } from './paths.js';

export interface IconProps {
  name: IconName;
  /** Taille en px (défaut 24). */
  size?: number;
  /**
   * Nom accessible. Sans titre, l'icône est décorative (`aria-hidden`) : le texte voisin porte le
   * sens. Une icône seule (bouton icône) doit recevoir un titre ou un `aria-label` sur le bouton.
   */
  title?: string;
  className?: string;
}

/** Icônes SVG maison (trait 2 px, grille 24), aucune ressource externe. */
export function Icon({ name, size = 24, title, className }: IconProps): ReactElement {
  const shapes = ICON_PATHS[name];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      className={className}
      {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })}
    >
      {shapes.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
