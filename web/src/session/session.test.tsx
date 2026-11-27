// @vitest-environment jsdom
import '../test/dom.js';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../api/api-context.js';
import { safeReturnPath } from '../app/guards.js';
import { applyTheme, readThemePreference, setThemePreference } from '../design/theme.js';
import { fakeApi, meBody, ok } from '../test/fake-api.js';
import { ActivityTracker } from './activity.js';
import { SessionProvider, useSession } from './session-context.js';
import { onSessionEnded } from './session-events.js';
import { SessionTimeout, secondsLeft } from './SessionTimeout.js';

function Status() {
  const { state } = useSession();
  return (
    <p>
      état : {state.status === 'anonymous' ? `anonyme (${state.endedReason ?? '-'})` : state.status}
    </p>
  );
}

describe('expiration de session', () => {
  it('calcule le temps restant', () => {
    expect(secondsLeft(0, 1800, 1_000)).toBe(1799);
    expect(secondsLeft(0, 60, 61_000)).toBe(-1);
  });

  it('avertit 2 minutes avant, prolonge avec « Rester connecté », puis expire', async () => {
    let now = 1_000_000;
    const clock = (): number => now;
    const activity = new ActivityTracker(clock, null);
    const { client, requests } = fakeApi({
      'GET /api/v1/setup/status': ok({ needsSetup: false }),
      'GET /api/v1/auth/me': ok({ ...meBody(), idleTimeoutSec: 600 }),
    });
    const ended = vi.fn();
    const off = onSessionEnded(ended);
    try {
      render(
        <ApiProvider client={client}>
          <SessionProvider activity={activity}>
            <Status />
            <SessionTimeout now={clock} tickMs={10} />
          </SessionProvider>
        </ApiProvider>,
      );
      expect(await screen.findByText('état : authenticated')).toBeTruthy();
      now = activity.lastActivity + 470_000; // 130 s restantes : pas encore d'avertissement
      await new Promise((r) => setTimeout(r, 40));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      now = activity.lastActivity + 500_000; // 100 s restantes
      const dialog = await screen.findByRole('alertdialog', {
        name: 'Votre session va bientôt expirer',
      });
      expect(dialog.textContent).toContain('1 min 40 s');
      const stay = screen.getByRole('button', { name: 'Rester connecté' });
      expect(document.activeElement).toBe(stay);
      const meCalls = requests.filter((r) => r.key === 'GET /api/v1/auth/me').length;
      await userEvent.click(stay);
      expect(requests.filter((r) => r.key === 'GET /api/v1/auth/me')).toHaveLength(meCalls + 1);
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

      now = activity.lastActivity + 601_000;
      expect(await screen.findByText('état : anonyme (expired)')).toBeTruthy();
      expect(ended).toHaveBeenCalledWith('expired');
    } finally {
      off();
    }
  });

  it('partage l’activité entre onglets', () => {
    const a = new ActivityTracker(() => 5_000, null);
    const seen = vi.fn();
    a.subscribe(seen);
    a.touch();
    expect(seen).toHaveBeenCalledWith(5_000);
    expect(a.lastActivity).toBe(5_000);
  });
});

describe('retour après connexion', () => {
  it.each([
    ['/compte', '/compte'],
    ['/produits?q=gants', '/produits?q=gants'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['https://evil.example', '/'],
    ['/connexion', '/'],
    [undefined, '/'],
  ])('%s → %s', (input, expected) => {
    expect(safeReturnPath(input)).toBe(expected);
  });
});

describe('thème', () => {
  it('mémorise la préférence et l’applique au document', () => {
    expect(readThemePreference()).toBe('system');
    expect(applyTheme()).toBe('light');
    setThemePreference('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(readThemePreference()).toBe('dark');
    setThemePreference('system');
    expect(readThemePreference()).toBe('system');
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
