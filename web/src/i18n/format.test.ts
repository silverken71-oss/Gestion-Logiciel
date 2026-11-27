import { describe, expect, it } from 'vitest';
import {
  formatCountdown,
  formatDate,
  formatDateTime,
  formatNumber,
  maskDateInput,
  parseFrenchDate,
  plural,
} from './format.js';

describe('dates françaises', () => {
  it.each([
    ['05/03/2027', '2027-03-05'],
    ['5/3/2027', '2027-03-05'],
    ['05.03.2027', '2027-03-05'],
    ['05-03-27', '2027-03-05'],
    ['05032027', '2027-03-05'],
    ['29/02/2028', '2028-02-29'],
    [' 31/12/2026 ', '2026-12-31'],
  ])('%s → %s', (input, iso) => {
    expect(parseFrenchDate(input)).toBe(iso);
  });

  it.each([
    '30/02/2027',
    '29/02/2027',
    '00/01/2027',
    '01/13/2027',
    '2027-03-05',
    'abc',
    '',
    '1/1/1800',
  ])('refuse %s', (input) => {
    expect(parseFrenchDate(input)).toBeNull();
  });

  it('formate une date ISO en JJ/MM/AAAA', () => {
    expect(formatDate('2027-03-05')).toBe('05/03/2027');
    expect(formatDate(null)).toBe('');
    expect(formatDate('n’importe quoi')).toBe('');
  });

  it('insère les barres pendant la frappe', () => {
    expect(maskDateInput('05')).toBe('05');
    expect(maskDateInput('0503')).toBe('05/03');
    expect(maskDateInput('050320')).toBe('05/03/20');
    expect(maskDateInput('0503202799')).toBe('05/03/2027');
    expect(maskDateInput('05/03/2027')).toBe('05/03/2027');
  });

  it('formate un horodatage dans le fuseau du cabinet', () => {
    expect(formatDateTime('2026-11-27T07:15:00.000Z', 'Europe/Paris')).toBe('27/11/2026 à 08:15');
    expect(formatDateTime('2026-11-27T07:15:00.000Z', 'Indian/Reunion')).toBe('27/11/2026 à 11:15');
    expect(formatDateTime('invalide')).toBe('');
  });
});

describe('nombres', () => {
  it('utilise la virgule décimale et les espaces de milliers', () => {
    expect(formatNumber(1234.5)).toMatch(/^1\s234,5$/u);
  });
  it('accorde le pluriel', () => {
    expect(plural(1, 'boîte')).toBe('1 boîte');
    expect(plural(0, 'boîte')).toBe('0 boîte');
    expect(plural(3, 'boîte')).toBe('3 boîtes');
    expect(plural(2, 'œil', 'yeux')).toBe('2 yeux');
    expect(plural(8, 'boîte')).toBe('8 boîtes');
    expect(plural(1, 'boîte')).toBe('1 boîte');
    expect(plural(5, 'pansements')).toBe('5 pansements');
    expect(plural(1200, 'flacon')).toBe(`${formatNumber(1200)} flacons`);
  });
  it('affiche un compte à rebours lisible', () => {
    expect(formatCountdown(125)).toBe('2 min 05 s');
    expect(formatCountdown(45)).toBe('45 s');
    expect(formatCountdown(-3)).toBe('0 s');
  });
});
