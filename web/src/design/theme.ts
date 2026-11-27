/**
 * Thème clair / sombre (§7) : préférence mémorisée localement, sinon `prefers-color-scheme`.
 * Le thème effectif est posé sur `<html data-theme>` ; `tokens.css` n'a que deux blocs.
 */

export type ThemePreference = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'gs-theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

function storage(): Storage | null {
  try {
    // Préférence d'affichage uniquement (aucune donnée sensible, §5.13).
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readThemePreference(): ThemePreference {
  const value = storage()?.getItem(STORAGE_KEY);
  return value === 'light' || value === 'dark' ? value : 'system';
}

function systemTheme(): Theme {
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches
    ? 'dark'
    : 'light';
}

export function resolveTheme(pref: ThemePreference): Theme {
  return pref === 'system' ? systemTheme() : pref;
}

export function applyTheme(pref: ThemePreference = readThemePreference()): Theme {
  const theme = resolveTheme(pref);
  document.documentElement.dataset.theme = theme;
  return theme;
}

export function setThemePreference(pref: ThemePreference): Theme {
  const s = storage();
  if (pref === 'system') s?.removeItem(STORAGE_KEY);
  else s?.setItem(STORAGE_KEY, pref);
  return applyTheme(pref);
}

/** Suit les changements du système tant que la préférence vaut « system ». */
export function watchSystemTheme(): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const mql = window.matchMedia(DARK_QUERY);
  const onChange = (): void => {
    if (readThemePreference() === 'system') applyTheme('system');
  };
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}
