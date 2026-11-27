import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { contrastRatio, readColorBlock } from './contrast.js';

// Lecture du fichier source (Vitest ne traite pas le CSS) : le test porte sur le fichier livré.
const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
const light = readColorBlock(css, ':root');
const dark = { ...light, ...readColorBlock(css, ":root[data-theme='dark']") };

/** [texte, fond] : texte normal ≥ 4,5:1. */
const TEXT_PAIRS: Array<[string, string]> = [
  ['text', 'bg'],
  ['text', 'surface'],
  ['text', 'surface-sunken'],
  ['text', 'primary-soft'],
  ['text-muted', 'bg'],
  ['text-muted', 'surface'],
  ['text-muted', 'surface-sunken'],
  ['link', 'surface'],
  ['link', 'bg'],
  ['primary', 'surface'],
  ['primary', 'primary-soft'],
  ['on-primary', 'primary'],
  ['on-primary', 'primary-hover'],
  ['on-danger', 'danger'],
  ['on-danger', 'danger-hover'],
  ['ok', 'ok-bg'],
  ['low', 'low-bg'],
  ['expiring', 'expiring-bg'],
  ['critical', 'critical-bg'],
  ['info', 'info-bg'],
  ['neutral', 'neutral-bg'],
  ['cold', 'cold-bg'],
  ['ok', 'surface'],
  ['low', 'surface'],
  ['expiring', 'surface'],
  ['critical', 'surface'],
  ['info', 'surface'],
  ['cold', 'surface'],
  ['text', 'ok-bg'],
  ['text', 'low-bg'],
  ['text', 'critical-bg'],
  ['text', 'info-bg'],
];

/** [élément, fond] : bordures de champ, focus, contours d'état ≥ 3:1 (WCAG 1.4.11). */
const UI_PAIRS: Array<[string, string]> = [
  ['border-strong', 'surface'],
  ['border-strong', 'bg'],
  ['focus', 'surface'],
  ['focus', 'bg'],
  ['focus', 'surface-sunken'],
  ['primary', 'bg'],
  ['danger', 'surface'],
  ['critical', 'bg'],
];

describe.each([
  ['clair', light],
  ['sombre', dark],
])('jetons de couleur — thème %s', (_name, palette) => {
  it.each(TEXT_PAIRS)('texte %s sur %s ≥ 4,5:1', (fg, bg) => {
    expect(palette[fg], fg).toBeDefined();
    expect(palette[bg], bg).toBeDefined();
    expect(contrastRatio(palette[fg]!, palette[bg]!)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(UI_PAIRS)('composant %s sur %s ≥ 3:1', (fg, bg) => {
    expect(contrastRatio(palette[fg]!, palette[bg]!)).toBeGreaterThanOrEqual(3);
  });
});

describe('jetons', () => {
  it('reprend les couleurs d’état imposées par l’architecture (§7) en thème clair', () => {
    expect(light.ok).toBe('#166534');
    expect(light.low).toBe('#9a3412');
    expect(light.expiring).toBe('#854d0e');
    expect(light.critical).toBe('#b91c1c');
  });
  it('définit en sombre chaque couleur du thème clair', () => {
    const darkOnly = readColorBlock(css, ":root[data-theme='dark']");
    expect(Object.keys(darkOnly).sort()).toEqual(Object.keys(light).sort());
  });
  it('n’utilise aucune ressource externe', () => {
    expect(css).not.toMatch(/url\(|@import|https?:/);
  });
  it('calcule le contraste comme WCAG (noir/blanc = 21)', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
  });
});
