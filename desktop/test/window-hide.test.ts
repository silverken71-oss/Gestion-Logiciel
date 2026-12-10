import { describe, expect, it } from 'vitest';
import { hideWindow, type HideableWindow } from '../src/window-hide.js';

function fakeWindow(fullScreen: boolean) {
  const calls: string[] = [];
  let leave: (() => void) | undefined;
  const win: HideableWindow = {
    isFullScreen: () => fullScreen,
    setFullScreen: (flag) => calls.push(`plein-écran:${flag}`),
    once: (_event, listener) => {
      leave = listener;
    },
    hide: () => calls.push('masquée'),
  };
  return { win, calls, finishTransition: () => leave?.() };
}

describe('fermeture de la fenêtre du poste principal', () => {
  it('masque directement une fenêtre ordinaire', () => {
    const { win, calls } = fakeWindow(false);
    hideWindow(win);
    expect(calls).toEqual(['masquée']);
  });

  it('quitte le plein écran avant de masquer (sinon écran noir sur macOS)', () => {
    const { win, calls, finishTransition } = fakeWindow(true);
    hideWindow(win);
    expect(calls).toEqual(['plein-écran:false']);
    finishTransition();
    expect(calls).toEqual(['plein-écran:false', 'masquée']);
  });
});
