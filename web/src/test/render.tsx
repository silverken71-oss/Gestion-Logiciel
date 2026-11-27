import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { ToastProvider } from '../design/components/Toast.js';

/** Rendu avec routeur en mémoire et notifications. */
export function renderWithProviders(ui: ReactElement, { route = '/' } = {}): RenderResult {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <ToastProvider>{ui}</ToastProvider>
    </MemoryRouter>,
  );
}
