import { newPasswordError } from '../auth/password-rules.js';

/** État du formulaire d'installation (logique pure, testée séparément). */
export interface SetupForm {
  setupToken: string;
  displayName: string;
  username: string;
  password: string;
  passwordConfirm: string;
  cabinetName: string;
  timezone: string;
  createDefaultLocations: boolean;
}

export type SetupField = Exclude<keyof SetupForm, 'createDefaultLocations'>;
export type SetupErrors = Partial<Record<SetupField, string>>;

export const DEFAULT_TIMEZONE = 'Europe/Paris';

export function emptySetupForm(): SetupForm {
  return {
    setupToken: '',
    displayName: '',
    username: '',
    password: '',
    passwordConfirm: '',
    cabinetName: '',
    timezone: DEFAULT_TIMEZONE,
    createDefaultLocations: true,
  };
}

/** Requête depuis le poste serveur lui-même : le jeton n'est pas exigé (§5.2). */
export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h === '::1' ||
    h === '[::1]' ||
    /^127(\.\d{1,3}){3}$/.test(h)
  );
}

/** Jeton base32 : majuscules, sans espaces ni tirets de présentation. */
export function normalizeSetupToken(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]/g, '');
}

const USERNAME = /^[\p{L}\p{N}._@-]{3,64}$/u;
// eslint-disable-next-line no-control-regex -- refus des caractères de contrôle (§5.6)
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/u;

/** Champs de chaque étape (index 0 à 2). */
export const STEP_FIELDS: readonly (readonly SetupField[])[] = [
  ['setupToken', 'displayName', 'username', 'password', 'passwordConfirm'],
  ['cabinetName', 'timezone'],
  [],
];

function textError(value: string, label: string, max: number): string | undefined {
  const v = value.trim();
  if (!v) return `Saisissez ${label}.`;
  if (v.length > max) return `${max} caractères au maximum.`;
  if (CONTROL.test(v)) return 'Caractère non autorisé.';
  return undefined;
}

/** Erreurs de l'étape (en français, disant quoi faire), dans l'ordre d'affichage. */
export function validateStep(step: number, f: SetupForm, needsToken: boolean): SetupErrors {
  const e: SetupErrors = {};
  if (step === 0) {
    if (needsToken) {
      const token = normalizeSetupToken(f.setupToken);
      if (!token) e.setupToken = 'Saisissez le jeton d’installation.';
      else if (!/^[A-Z2-7]{1,64}$/.test(token))
        e.setupToken = 'Le jeton ne contient que des lettres et les chiffres 2 à 7.';
    }
    const dn = textError(f.displayName, 'votre nom', 100);
    if (dn) e.displayName = dn;
    const u = f.username.trim();
    if (!u) e.username = 'Choisissez un identifiant.';
    else if (!USERNAME.test(u))
      e.username = 'De 3 à 64 caractères : lettres, chiffres, point, tiret bas, tiret ou arobase.';
    const pw = newPasswordError(f.password, { username: u });
    if (pw) e.password = pw;
    else if (f.passwordConfirm !== f.password)
      e.passwordConfirm = 'Les deux mots de passe ne sont pas identiques.';
  }
  if (step === 1) {
    const cn = textError(f.cabinetName, 'le nom du cabinet', 100);
    if (cn) e.cabinetName = cn;
    else if (
      f.password
        .normalize('NFC')
        .toLocaleLowerCase('fr')
        .includes(f.cabinetName.trim().toLocaleLowerCase('fr')) &&
      f.cabinetName.trim().length >= 3
    )
      e.cabinetName =
        'Votre mot de passe contient ce nom : revenez à l’étape 1 pour en choisir un autre.';
    if (!f.timezone) e.timezone = 'Choisissez un fuseau horaire.';
  }
  return e;
}

const SERVER_FIELD: Record<string, SetupField> = {
  setupToken: 'setupToken',
  'admin.username': 'username',
  'admin.displayName': 'displayName',
  'admin.password': 'password',
  cabinetName: 'cabinetName',
  timezone: 'timezone',
};

/** Erreurs par champ renvoyées par le serveur → étape à rouvrir et messages. */
export function mapServerFields(
  fields: Readonly<Record<string, string>>,
): { step: number; errors: SetupErrors } | null {
  const errors: SetupErrors = {};
  for (const [key, message] of Object.entries(fields)) {
    const field = SERVER_FIELD[key];
    if (field) errors[field] = message;
  }
  const keys = Object.keys(errors) as SetupField[];
  if (keys.length === 0) return null;
  const step = STEP_FIELDS.findIndex((fs) => keys.some((k) => fs.includes(k)));
  return { step: Math.max(0, step), errors };
}

const TIMEZONES: ReadonlyArray<[string, string]> = [
  ['Europe/Paris', 'France métropolitaine (Paris)'],
  ['America/Guadeloupe', 'Guadeloupe'],
  ['America/Martinique', 'Martinique'],
  ['America/Cayenne', 'Guyane'],
  ['Indian/Reunion', 'La Réunion'],
  ['Indian/Mayotte', 'Mayotte'],
  ['America/Miquelon', 'Saint-Pierre-et-Miquelon'],
  ['Pacific/Noumea', 'Nouvelle-Calédonie'],
  ['Pacific/Tahiti', 'Polynésie française (Tahiti)'],
  ['Pacific/Wallis', 'Wallis-et-Futuna'],
  ['Europe/Brussels', 'Belgique'],
  ['Europe/Luxembourg', 'Luxembourg'],
  ['Europe/Monaco', 'Monaco'],
  ['Europe/Zurich', 'Suisse'],
  ['America/Toronto', 'Canada (Québec, Ontario)'],
];

/** Fuseaux proposés (francophonie), limités à ceux que connaît le navigateur. */
export function timezoneOptions(): Array<{ value: string; label: string }> {
  return TIMEZONES.filter(([tz]) => {
    try {
      new Intl.DateTimeFormat('fr-FR', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }).map(([value, label]) => ({ value, label: `${label} — ${value}` }));
}
