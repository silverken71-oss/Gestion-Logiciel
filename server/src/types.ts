/** Types transverses du serveur (contrats §9.1). */
import type { Channel, Role } from '@gestion-stock/shared';

/** Auteur authentifié d'une requête. */
export interface Actor {
  userId: number;
  role: Role;
  sessionId: string;
}

/** Horloge injectable (tests : horloge factice). */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export type { Channel };
