/**
 * Politique de mot de passe (§5.2, ENF-01) : 12 à 128 caractères (schéma zod), aucune règle de
 * composition ; refus s'il figure dans la liste des mots de passe courants, s'il contient
 * l'identifiant ou le nom du cabinet, ou s'il n'est fait que d'un seul caractère répété.
 */
import { readFileSync } from 'node:fs';
import { AppError } from '../../errors.js';

let defaultList: ReadonlySet<string> | undefined;

/** Liste embarquée `assets/common-passwords.txt` (SecLists, licence MIT), chargée une fois. */
export function loadCommonPasswords(): ReadonlySet<string> {
  if (!defaultList) {
    const raw = readFileSync(new URL('../../assets/common-passwords.txt', import.meta.url), 'utf8');
    defaultList = new Set(
      raw
        .split(/\r?\n/)
        .map((l) => l.trim().toLowerCase())
        .filter((l) => l.length > 0),
    );
  }
  return defaultList;
}

/** Minuscules, sans accents ni séparateurs : « Cabinet Dr Martin » → « cabinetdrmartin ». */
export function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export interface PolicyContext {
  username: string;
  cabinetName: string;
  common?: ReadonlySet<string>;
}

/** Raison du refus (message affichable) ou `null` si le mot de passe est accepté. */
export function passwordPolicyViolation(password: string, ctx: PolicyContext): string | null {
  const pw = password.normalize('NFC');
  if (pw.length < 12 || pw.length > 128) return 'Entre 12 et 128 caractères.';
  const common = ctx.common ?? loadCommonPasswords();
  if (common.has(pw.toLowerCase()) || common.has(pw.trim().toLowerCase()))
    return 'Ce mot de passe est trop courant.';
  if (new Set(pw).size === 1) return 'Ce mot de passe est trop simple.';
  const folded = fold(pw);
  const user = fold(ctx.username);
  if (user.length >= 3 && folded.includes(user))
    return 'Le mot de passe ne doit pas contenir l’identifiant.';
  const cabinet = fold(ctx.cabinetName);
  if (cabinet.length >= 4 && folded.includes(cabinet))
    return 'Le mot de passe ne doit pas contenir le nom du cabinet.';
  return null;
}

/** Lève 422 `PASSWORD_POLICY` avec le champ concerné. */
export function assertPasswordPolicy(password: string, ctx: PolicyContext, field: string): void {
  const reason = passwordPolicyViolation(password, ctx);
  if (reason) throw AppError.of('PASSWORD_POLICY', undefined, { fields: { [field]: reason } });
}
