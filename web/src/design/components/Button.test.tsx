// @vitest-environment jsdom
import '../../test/dom.js';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button.js';

describe('Button', () => {
  it('est de type button par défaut et déclenche onClick', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Sortir 3 boîtes</Button>);
    const btn = screen.getByRole('button', { name: 'Sortir 3 boîtes' });
    expect(btn.getAttribute('type')).toBe('button');
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledOnce();
    expect(btn.className).toMatch(/button/);
  });
});
