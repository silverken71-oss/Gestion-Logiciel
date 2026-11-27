// @vitest-environment jsdom
import '../../test/dom.js';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../../app.js';
import { AppRoutes } from '../../router.js';
import { fakeApi, meBody, ok } from '../../test/fake-api.js';

const REASON = 'Indisponible hors ligne';
let offline = false;

vi.mock('../../offline/OfflineProvider.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../offline/OfflineProvider.js')>();
  return {
    ...actual,
    useWriteGuard: () =>
      offline ? { disabled: true, reason: REASON } : { disabled: false, reason: undefined },
  };
});

const API = '/api/v1';

async function renderAdmin(route: string) {
  const { client } = fakeApi({
    [`GET ${API}/setup/status`]: ok({ needsSetup: false }),
    [`GET ${API}/auth/me`]: ok(meBody({ role: 'admin' })),
    [`GET ${API}/categories`]: ok([]),
    [`GET ${API}/locations`]: ok([]),
  });
  render(
    <MemoryRouter initialEntries={[route]}>
      <AppProviders client={client}>
        <AppRoutes />
      </AppProviders>
    </MemoryRouter>,
  );
}

describe('écrans admin : garde d’écriture', () => {
  it.each([
    ['/admin/categories', 'Nouvelle catégorie'],
    ['/admin/emplacements', 'Nouvel emplacement'],
  ])('%s : le bouton « %s » est désactivé hors ligne', async (route, label) => {
    offline = true;
    await renderAdmin(route);
    const button = await screen.findByRole('button', { name: label });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute('title')).toBe(REASON);
  });

  it('reste actif en ligne', async () => {
    offline = false;
    await renderAdmin('/admin/categories');
    const button = await screen.findByRole('button', { name: 'Nouvelle catégorie' });
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });
});
