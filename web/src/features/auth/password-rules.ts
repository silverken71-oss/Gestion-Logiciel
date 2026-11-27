/** Règles de mot de passe vérifiables dans le navigateur (§5.2) ; le serveur vérifie le reste. */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

/** Longueur en caractères après normalisation NFC (comme le serveur). */
export function passwordLength(value: string): number {
  return [...value.normalize('NFC')].length;
}

/** Message d'erreur du nouveau mot de passe, ou `null` s'il est acceptable localement. */
export function newPasswordError(
  value: string,
  context: { username?: string; cabinetName?: string } = {},
): string | null {
  const len = passwordLength(value);
  if (len === 0) return 'Choisissez un mot de passe.';
  if (len < PASSWORD_MIN)
    return `Le mot de passe doit contenir au moins ${PASSWORD_MIN} caractères (actuellement ${len}).`;
  if (len > PASSWORD_MAX) return `Le mot de passe ne doit pas dépasser ${PASSWORD_MAX} caractères.`;
  const lower = value.normalize('NFC').toLocaleLowerCase('fr');
  const username = context.username?.trim().toLocaleLowerCase('fr');
  if (username && username.length >= 3 && lower.includes(username))
    return 'Le mot de passe ne doit pas contenir votre identifiant.';
  const cabinet = context.cabinetName?.trim().toLocaleLowerCase('fr');
  if (cabinet && cabinet.length >= 3 && lower.includes(cabinet))
    return 'Le mot de passe ne doit pas contenir le nom du cabinet.';
  return null;
}

export const PASSWORD_HINT = `Au moins ${PASSWORD_MIN} caractères. Une phrase facile à retenir convient très bien (par exemple trois ou quatre mots). Le collage et les gestionnaires de mots de passe sont autorisés.`;
