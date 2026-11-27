/**
 * Préparation des tests de composants (à importer en tête de chaque fichier `*.test.tsx`,
 * accompagné du commentaire `@vitest-environment jsdom`) :
 * nettoyage du DOM entre tests et compléments d'API absentes de jsdom.
 */
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-theme');
  window.localStorage.clear();
});

// matchMedia : faux par défaut ; `setViewportWidth` simule une largeur d'écran.
let viewportWidth = 1280;
const mediaListeners = new Set<() => void>();

function evaluate(query: string): boolean {
  const max = /max-width:\s*([\d.]+)px/.exec(query);
  const min = /min-width:\s*([\d.]+)px/.exec(query);
  if (max) return viewportWidth <= Number(max[1]);
  if (min) return viewportWidth >= Number(min[1]);
  return false;
}

window.matchMedia = (query: string): MediaQueryList =>
  ({
    get matches() {
      return evaluate(query);
    },
    media: query,
    onchange: null,
    addEventListener: (_: string, fn: () => void) => mediaListeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => mediaListeners.delete(fn),
    addListener: (fn: () => void) => mediaListeners.add(fn),
    removeListener: (fn: () => void) => mediaListeners.delete(fn),
    dispatchEvent: () => true,
  }) as unknown as MediaQueryList;

export function setViewportWidth(width: number): void {
  viewportWidth = width;
  for (const fn of mediaListeners) fn();
}

afterEach(() => setViewportWidth(1280));

// <dialog> : jsdom ne gère pas showModal/close.
const proto = HTMLDialogElement.prototype as HTMLDialogElement & {
  showModal: () => void;
  close: () => void;
};
if (typeof proto.showModal !== 'function' || !('__polyfilled' in proto)) {
  Object.assign(proto, {
    __polyfilled: true,
    showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
    close(this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    },
  });
}

if (!('scrollIntoView' in Element.prototype)) {
  Object.assign(Element.prototype, { scrollIntoView: () => undefined });
}
