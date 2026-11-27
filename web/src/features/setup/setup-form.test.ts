import { describe, expect, it } from 'vitest';
import { newPasswordError, passwordLength } from '../auth/password-rules.js';
import {
  emptySetupForm,
  isLoopbackHost,
  mapServerFields,
  normalizeSetupToken,
  timezoneOptions,
  validateStep,
} from './setup-form.js';

const valid = {
  ...emptySetupForm(),
  displayName: 'Dr Martin',
  username: 'dr.martin',
  password: 'cheval agrafe batterie',
  passwordConfirm: 'cheval agrafe batterie',
  cabinetName: 'Cabinet du Parc',
};

describe('formulaire d’installation', () => {
  it('n’exige le jeton que hors du poste serveur', () => {
    expect(isLoopbackHost('localhost')).toBe(true);
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(isLoopbackHost('[::1]')).toBe(true);
    expect(isLoopbackHost('192.168.1.10')).toBe(false);
    expect(isLoopbackHost('pc-cabinet.local')).toBe(false);
    expect(isLoopbackHost('localhost.evil.fr')).toBe(false);
    expect(validateStep(0, valid, false)).toEqual({});
    expect(validateStep(0, valid, true).setupToken).toMatch(/Saisissez le jeton/);
    expect(validateStep(0, { ...valid, setupToken: 'abcd-efgh 2345' }, true)).toEqual({});
    expect(validateStep(0, { ...valid, setupToken: 'ABC1' }, true).setupToken).toMatch(/2 à 7/);
    expect(normalizeSetupToken(' abcd-efgh ')).toBe('ABCDEFGH');
  });

  it('valide identité, identifiant et mot de passe', () => {
    const e = validateStep(
      0,
      { ...valid, displayName: ' ', username: 'a b', passwordConfirm: 'x' },
      false,
    );
    expect(Object.keys(e)).toEqual(['displayName', 'username', 'passwordConfirm']);
    expect(
      validateStep(
        0,
        { ...valid, password: 'dr.martin et compagnie', passwordConfirm: 'dr.martin et compagnie' },
        false,
      ).password,
    ).toMatch(/identifiant/);
    expect(validateStep(0, { ...valid, displayName: 'a\u0007b' }, false).displayName).toMatch(
      /non autorisé/,
    );
  });

  it('refuse un nom de cabinet contenu dans le mot de passe', () => {
    expect(validateStep(1, valid, false)).toEqual({});
    expect(validateStep(1, { ...valid, cabinetName: 'agrafe' }, false).cabinetName).toMatch(
      /étape 1/,
    );
    expect(validateStep(1, { ...valid, cabinetName: '' }, false).cabinetName).toMatch(
      /nom du cabinet/,
    );
  });

  it('associe les erreurs du serveur à l’étape concernée', () => {
    expect(mapServerFields({ cabinetName: 'Trop long' })).toEqual({
      step: 1,
      errors: { cabinetName: 'Trop long' },
    });
    expect(mapServerFields({ 'admin.username': 'Pris' })).toEqual({
      step: 0,
      errors: { username: 'Pris' },
    });
    expect(mapServerFields({ inconnu: 'x' })).toBeNull();
  });

  it('propose Paris et les fuseaux d’outre-mer', () => {
    const values = timezoneOptions().map((o) => o.value);
    expect(values[0]).toBe('Europe/Paris');
    expect(values).toContain('Indian/Reunion');
  });
});

describe('règles de mot de passe', () => {
  it('compte les caractères après normalisation NFC, sans règle de composition', () => {
    expect(passwordLength('é')).toBe(1);
    expect(newPasswordError('a'.repeat(11))).toMatch(/actuellement 11/);
    expect(newPasswordError('tout en minuscules sans chiffre')).toBeNull();
    expect(newPasswordError('a'.repeat(129))).toMatch(/128/);
    expect(newPasswordError('')).toMatch(/Choisissez/);
  });
});
