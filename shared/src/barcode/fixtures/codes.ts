/**
 * Jeu de codes de test (≥ 20) : lectures brutes et résultat attendu (année de référence 2026).
 * Les GTIN sont réels (EAN) ou générés avec clé de contrôle valide ; aucune donnée patient.
 */
import type { BarcodeErrorReason, BarcodeWarning, ParsedBarcode } from '../index.js';

const GS = '\x1D';

export interface BarcodeFixture {
  name: string;
  raw: string;
  /** Résultat attendu si lecture valide. */
  parsed?: ParsedBarcode;
  warnings?: BarcodeWarning[];
  /** Motif d'échec attendu si lecture invalide. */
  reason?: BarcodeErrorReason;
}

export const REF_YEAR = 2026;

export const FIXTURES: BarcodeFixture[] = [
  { name: 'EAN-13 réel', raw: '4006381333931', parsed: { kind: 'GTIN', gtin14: '04006381333931' } },
  {
    name: 'EAN-13 de type CIP13 généré',
    raw: '3400930000014',
    parsed: { kind: 'GTIN', gtin14: '03400930000014' },
  },
  {
    name: 'EAN-13 avec ]E0',
    raw: ']E03400930000014',
    parsed: { kind: 'GTIN', gtin14: '03400930000014' },
  },
  { name: 'EAN-8', raw: '96385074', parsed: { kind: 'GTIN', gtin14: '00000096385074' } },
  { name: 'UPC-A', raw: '036000291452', parsed: { kind: 'GTIN', gtin14: '00036000291452' } },
  {
    name: 'GTIN-14 seul',
    raw: '04006381333931',
    parsed: { kind: 'GTIN', gtin14: '04006381333931' },
  },
  {
    name: 'EAN-13 avec CR/LF de douchette',
    raw: '4006381333931\r\n',
    parsed: { kind: 'GTIN', gtin14: '04006381333931' },
  },
  { name: 'EAN-13 clé fausse', raw: '4006381333932', reason: 'BAD_CHECK_DIGIT' },
  { name: 'EAN-8 clé fausse', raw: '96385075', reason: 'BAD_CHECK_DIGIT' },
  {
    name: 'EF-23 corrigé (GTIN 03400912345676)',
    raw: '01034009123456761726063010AB12',
    parsed: { kind: 'GS1', gtin14: '03400912345676', expiry: '2026-06-30', lot: 'AB12' },
  },
  {
    name: 'EF-23 d’origine : clé fausse refusée',
    raw: '01034009123456781726063010AB12',
    reason: 'BAD_CHECK_DIGIT',
  },
  {
    name: 'DataMatrix ]d2 avec GS entre lot et série',
    raw: `]d201034009123456761726063010AB12${GS}21SER99`,
    parsed: {
      kind: 'GS1',
      gtin14: '03400912345676',
      expiry: '2026-06-30',
      lot: 'AB12',
      serial: 'SER99',
    },
  },
  {
    name: 'Lot avant péremption, séparé par GS',
    raw: `]d20103400912345676${'10'}LOT-7${GS}17270331`,
    parsed: { kind: 'GS1', gtin14: '03400912345676', lot: 'LOT-7', expiry: '2027-03-31' },
  },
  {
    name: 'Jour 00 = dernier jour du mois (février 2028 bissextile)',
    raw: '0103400912345676' + '17280200' + '10X1',
    parsed: { kind: 'GS1', gtin14: '03400912345676', expiry: '2028-02-29', lot: 'X1' },
  },
  {
    name: 'Jour 00 février 2027',
    raw: ']C10103400912345676' + '17270200' + '10B2',
    parsed: { kind: 'GS1', gtin14: '03400912345676', expiry: '2027-02-28', lot: 'B2' },
  },
  {
    name: 'GS1-128 ]C1 avec AI 11 ignoré',
    raw: ']C10103400930000014' + '11250101' + '17261231' + '10L9',
    parsed: { kind: 'GS1', gtin14: '03400930000014', expiry: '2026-12-31', lot: 'L9' },
  },
  {
    name: 'QR GS1 ]Q3',
    raw: `]Q30103400930000014${'17'}260930${'10'}Q3${GS}21AB`,
    parsed: {
      kind: 'GS1',
      gtin14: '03400930000014',
      expiry: '2026-09-30',
      lot: 'Q3',
      serial: 'AB',
    },
  },
  {
    name: 'Forme lisible (01)(17)(10)',
    raw: '(01)03400912345676(17)260630(10)AB12',
    parsed: { kind: 'GS1', gtin14: '03400912345676', expiry: '2026-06-30', lot: 'AB12' },
  },
  {
    name: 'Forme lisible avec série (21)',
    raw: '(01)03400912345676(21)S/N1(10)LT',
    parsed: { kind: 'GS1', gtin14: '03400912345676', serial: 'S/N1', lot: 'LT' },
  },
  {
    name: 'Siècle GS1 : année 99 → 1999',
    raw: '(01)03400912345676(17)990100',
    parsed: { kind: 'GS1', gtin14: '03400912345676', expiry: '1999-01-31' },
  },
  {
    name: 'GTIN seul en AI 01',
    raw: ']d20103400912345676',
    parsed: { kind: 'GS1', gtin14: '03400912345676' },
  },
  {
    name: 'GS perdu : lot lu jusqu’à la fin (non ambigu)',
    raw: '0103400912345676' + '10' + '26X11',
    parsed: { kind: 'GS1', gtin14: '03400912345676', lot: '26X11' },
    warnings: [],
  },
  {
    name: 'GS perdu : lot trop long, série rattrapée (ambigu)',
    raw: '0103400912345676' + '10' + '12345678901234567890' + '21S1',
    parsed: { kind: 'GS1', gtin14: '03400912345676', lot: '12345678901234567890', serial: 'S1' },
    warnings: ['AMBIGUOUS_GS1'],
  },
  {
    name: 'GS perdu : lot terminé par une date (ambigu)',
    raw: '0103400912345676' + '10AB12' + '17260630',
    parsed: { kind: 'GS1', gtin14: '03400912345676', lot: 'AB1217260630' },
    warnings: ['AMBIGUOUS_GS1'],
  },
  {
    name: 'AI inconnu après le GTIN ignoré',
    raw: '0103400912345676' + '17260630' + '8012XYZ',
    parsed: { kind: 'GS1', gtin14: '03400912345676', expiry: '2026-06-30' },
    warnings: ['UNKNOWN_AI_IGNORED'],
  },
  { name: 'Date invalide (mois 13)', raw: '(01)03400912345676(17)261301', reason: 'INVALID_DATE' },
  {
    name: 'Date invalide (30 février)',
    raw: '(01)03400912345676(17)260230',
    reason: 'INVALID_DATE',
  },
  { name: 'GS1 sans AI 01', raw: ']d21726063010AB12', reason: 'UNSUPPORTED' },
  { name: 'GS1 AI 17 tronqué', raw: '010340091234567617260', reason: 'MALFORMED_GS1' },
  {
    name: 'Lot trop long en forme lisible',
    raw: '(01)03400912345676(10)123456789012345678901',
    reason: 'MALFORMED_GS1',
  },
  { name: 'Code interne', raw: 'GANTS-M', parsed: { kind: 'INTERNAL', internalValue: 'GANTS-M' } },
  {
    name: 'Code interne numérique de longueur 10',
    raw: '1234567890',
    parsed: { kind: 'INTERNAL', internalValue: '1234567890' },
  },
  { name: 'Vide', raw: '', reason: 'EMPTY' },
  { name: 'Trop long', raw: '1'.repeat(300), reason: 'TOO_LONG' },
  { name: 'Caractères de contrôle', raw: '\u0000\u0001', reason: 'INVALID_CHARACTERS' },
];
