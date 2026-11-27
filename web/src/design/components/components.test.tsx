// @vitest-environment jsdom
import { setViewportWidth } from '../../test/dom.js';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { axeViolations } from '../../test/axe.js';
import { Banner } from './Banner.js';
import { BigAction } from './BigAction.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { DataTable, type Column, type SortState } from './DataTable.js';
import { DateField } from './DateField.js';
import { Dialog } from './Dialog.js';
import { EmptyState } from './EmptyState.js';
import { Field } from './Field.js';
import { NumberField } from './NumberField.js';
import { Pagination, pageWindow } from './Pagination.js';
import { Select } from './Select.js';
import { SkipLink } from './SkipLink.js';
import { StatusBadge } from './StatusBadge.js';
import { alertTypeStatus, expiryLabel, productStateStatus } from './status.js';
import { Stepper } from './Stepper.js';
import { TextAreaField, PATIENT_WARNING } from './TextAreaField.js';
import { ToastProvider, useToast } from './Toast.js';

describe('Field', () => {
  it('relie libellé, aide et erreur au champ, et l’annonce invalide', async () => {
    const { container } = render(
      <Field
        label="Identifiant"
        hint="3 caractères minimum"
        error="Identifiant déjà pris."
        required
      />,
    );
    const input = screen.getByLabelText(/Identifiant/);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-required')).toBe('true');
    const describedBy = (input.getAttribute('aria-describedby') ?? '').split(' ');
    const texts = describedBy.map((id) => document.getElementById(id)?.textContent);
    expect(texts).toEqual(['Erreur : Identifiant déjà pris.', '3 caractères minimum']);
    expect(screen.getByText('(obligatoire)')).toBeTruthy();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('affiche et masque un mot de passe sans changer le champ', async () => {
    render(<Field label="Mot de passe" type="password" revealable defaultValue="secret" />);
    const input = screen.getByLabelText('Mot de passe');
    expect(input.getAttribute('type')).toBe('password');
    await userEvent.click(screen.getByRole('button', { name: 'Afficher le mot de passe' }));
    expect(input.getAttribute('type')).toBe('text');
    await userEvent.click(screen.getByRole('button', { name: 'Masquer le mot de passe' }));
    expect(input.getAttribute('type')).toBe('password');
  });
});

function NumberHarness({ onValue }: { onValue: (v: number | null) => void }) {
  const [v, setV] = useState<number | null>(1);
  return (
    <NumberField
      label="Quantité"
      unit="boîtes"
      min={1}
      max={3}
      value={v}
      onChange={(n) => {
        setV(n);
        onValue(n);
      }}
    />
  );
}

describe('NumberField', () => {
  it('respecte les bornes avec les boutons et les flèches', async () => {
    const onValue = vi.fn();
    const { container } = render(<NumberHarness onValue={onValue} />);
    const minus = screen.getByRole('button', { name: 'Diminuer Quantité' });
    expect((minus as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Augmenter Quantité' }));
    const input = screen.getByLabelText<HTMLInputElement>('Quantité');
    expect(input.value).toBe('2');
    await userEvent.type(input, '{ArrowUp}{ArrowUp}');
    expect(input.value).toBe('3');
    expect(onValue).toHaveBeenLastCalledWith(3);
    expect(await axeViolations(container)).toEqual([]);
  });

  it('accepte la saisie libre et le champ vide', async () => {
    const onValue = vi.fn();
    render(<NumberHarness onValue={onValue} />);
    const input = screen.getByLabelText('Quantité');
    await userEvent.clear(input);
    expect(onValue).toHaveBeenLastCalledWith(null);
    await userEvent.type(input, '12');
    expect(onValue).toHaveBeenLastCalledWith(12);
    await userEvent.type(input, 'x');
    expect(onValue).toHaveBeenCalledTimes(3);
  });
});

describe('DateField', () => {
  it('convertit JJ/MM/AAAA en ISO et signale une date inexistante', async () => {
    const onChange = vi.fn();
    render(<DateField label="Péremption" value={null} onChange={onChange} />);
    const input = screen.getByLabelText<HTMLInputElement>('Péremption');
    await userEvent.type(input, '05032027');
    expect(input.value).toBe('05/03/2027');
    expect(onChange).toHaveBeenLastCalledWith('2027-03-05');
    await userEvent.clear(input);
    await userEvent.type(input, '31022027');
    await userEvent.tab();
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(screen.getByText(/Date inconnue/)).toBeTruthy();
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });
});

describe('Select et TextAreaField', () => {
  it('rend une liste native étiquetée', async () => {
    const { container } = render(
      <Select
        label="Emplacement"
        placeholder="Choisir…"
        options={[{ value: '1', label: 'Réserve' }]}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Emplacement' })).toBeTruthy();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('affiche l’avertissement patient et le compteur de caractères', async () => {
    const { container } = render(
      <TextAreaField
        label="Note"
        value="abc"
        maxLength={140}
        patientWarning
        onChange={() => undefined}
      />,
    );
    const area = screen.getByLabelText('Note');
    const described = area.getAttribute('aria-describedby') ?? '';
    expect(described.split(' ')).toHaveLength(2);
    expect(screen.getByText(PATIENT_WARNING)).toBeTruthy();
    expect(screen.getByText('137 caractères restants')).toBeTruthy();
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe('StatusBadge', () => {
  it('associe toujours icône et texte', () => {
    render(<StatusBadge status="expiring" label={expiryLabel(6)} />);
    const badge = screen.getByText('Périme dans 6 j').parentElement!;
    expect(badge.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it('traduit les états métier', () => {
    expect(productStateStatus('RUPTURE')).toBe('out');
    expect(productStateStatus('PERIME')).toBe('expired');
    expect(alertTypeStatus('TROUSSE_INCOMPLETE').label).toBe('Trousse incomplète');
    expect(expiryLabel(0)).toBe('Périme aujourd’hui');
    expect(expiryLabel(-2)).toBe('Périmé depuis 2 j');
  });
});

describe('Dialog et ConfirmDialog', () => {
  it('ouvre une modale nommée, ferme sur Échap et rend le focus', async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Ouvrir
          </button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Choisir un lot">
            <p>Contenu</p>
          </Dialog>
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Ouvrir' });
    await userEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Choisir un lot' });
    expect(dialog.hasAttribute('open')).toBe(true);
    act(() => {
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    });
    expect(screen.queryByText('Contenu')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('place le focus sur « Annuler » et attend la fin de l’action', async () => {
    let resolve!: () => void;
    const onConfirm = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    const { baseElement } = render(
      <ConfirmDialog
        open
        title="Annuler la sortie ?"
        message="Le stock sera rétabli."
        confirmLabel="Annuler la sortie"
        cancelLabel="Garder"
        tone="danger"
        onConfirm={onConfirm}
        onCancel={() => undefined}
      />,
    );
    const dialog = screen.getByRole('alertdialog', { name: 'Annuler la sortie ?' });
    expect(dialog.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Garder' }));
    const confirm = within(dialog).getByRole('button', { name: 'Annuler la sortie' });
    await userEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(confirm.getAttribute('aria-busy')).toBe('true');
    await act(() => {
      resolve();
      return Promise.resolve();
    });
    expect(confirm.getAttribute('aria-busy')).toBeNull();
    expect(await axeViolations(baseElement)).toEqual([]);
  });
});

describe('Toast', () => {
  function Trigger({ tone }: { tone: 'success' | 'error' }) {
    const toast = useToast();
    return (
      <button
        type="button"
        onClick={() =>
          toast.show({
            tone,
            title: tone === 'error' ? 'Stock insuffisant' : 'Sortie enregistrée',
            action:
              tone === 'success' ? { label: 'Annuler la sortie', onAction: onUndo } : undefined,
          })
        }
      >
        Déclencher {tone}
      </button>
    );
  }
  const onUndo = vi.fn();

  it('annonce les succès poliment et les erreurs immédiatement', async () => {
    render(
      <ToastProvider>
        <Trigger tone="success" />
        <Trigger tone="error" />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Déclencher success' }));
    await userEvent.click(screen.getByRole('button', { name: 'Déclencher error' }));
    expect(within(screen.getByRole('status')).getByText('Sortie enregistrée')).toBeTruthy();
    expect(within(screen.getByRole('alert')).getByText('Stock insuffisant')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Annuler la sortie' }));
    expect(onUndo).toHaveBeenCalledOnce();
    expect(screen.queryByText('Sortie enregistrée')).toBeNull();
  });

  it('disparaît après le délai, sauf pendant le survol', () => {
    vi.useFakeTimers();
    try {
      render(
        <ToastProvider>
          <Trigger tone="error" />
        </ToastProvider>,
      );
      act(() => screen.getByRole('button', { name: 'Déclencher error' }).click());
      const toast = screen.getByText('Stock insuffisant').closest('div')!.parentElement!;
      act(() => {
        toast.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      });
      act(() => {
        vi.advanceTimersByTime(20_000);
      });
      expect(screen.queryByText('Stock insuffisant')).not.toBeNull();
      act(() => {
        toast.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
      });
      act(() => {
        vi.advanceTimersByTime(8_100);
      });
      expect(screen.queryByText('Stock insuffisant')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

interface Row {
  id: number;
  name: string;
  qty: number;
}
const rows: Row[] = [
  { id: 1, name: 'Compresses', qty: 4 },
  { id: 2, name: 'Gants', qty: 0 },
];
const columns: Column<Row>[] = [
  { key: 'name', header: 'Produit', isRowHeader: true, sortable: true },
  { key: 'qty', header: 'Quantité', align: 'end' },
];

describe('DataTable', () => {
  it('rend un tableau légendé avec tri annoncé', async () => {
    const onSort = vi.fn();
    const sort: SortState = { key: 'name', desc: false };
    const { container } = render(
      <DataTable
        caption="Produits"
        columns={columns}
        rows={rows}
        getRowKey={(r) => r.id}
        sort={sort}
        onSortChange={onSort}
      />,
    );
    const table = screen.getByRole('table', { name: 'Produits' });
    expect(within(table).getByRole('rowheader', { name: 'Gants' })).toBeTruthy();
    const header = within(table).getByRole('columnheader', { name: /Produit/ });
    expect(header.getAttribute('aria-sort')).toBe('ascending');
    await userEvent.click(within(header).getByRole('button'));
    expect(onSort).toHaveBeenCalledWith({ key: 'name', desc: true });
    expect(await axeViolations(container)).toEqual([]);
  });

  it('passe en cartes sous 768 px', async () => {
    setViewportWidth(500);
    const { container } = render(
      <DataTable
        caption="Produits"
        columns={columns}
        rows={rows}
        getRowKey={(r) => r.id}
        rowActions={(r) => <button type="button">{`Sortir ${r.name}`}</button>}
      />,
    );
    expect(screen.queryByRole('table')).toBeNull();
    const list = screen.getByRole('list', { name: 'Produits' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getByRole('heading', { name: 'Gants' })).toBeTruthy();
    expect(within(list).getByRole('button', { name: 'Sortir Gants' })).toBeTruthy();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('affiche l’état vide fourni', () => {
    render(
      <DataTable
        caption="Produits"
        columns={columns}
        rows={[]}
        getRowKey={(r) => r.id}
        empty={<EmptyState title="Aucun produit" />}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Aucun produit' })).toBeTruthy();
  });
});

describe('Pagination', () => {
  it('calcule une fenêtre de pages avec ellipses', () => {
    expect(pageWindow(1, 1)).toEqual([1]);
    expect(pageWindow(5, 10)).toEqual([1, null, 4, 5, 6, null, 10]);
    expect(pageWindow(2, 4)).toEqual([1, 2, 3, 4]);
  });

  it('indique la page courante et la plage affichée', async () => {
    const onPage = vi.fn();
    const { container } = render(
      <Pagination page={2} pageSize={50} total={120} onPageChange={onPage} itemLabel="produits" />,
    );
    expect(screen.getByText('51 à 100 sur 120 produits')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Page 2' }).getAttribute('aria-current')).toBe(
      'page',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Suivante' }));
    expect(onPage).toHaveBeenCalledWith(3);
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe('Stepper, Banner, SkipLink, BigAction', () => {
  it('marque l’étape courante', () => {
    render(<Stepper steps={['Compte', 'Cabinet', 'Fin']} current={1} />);
    expect(screen.getByText('Étape 2 sur 3 : Cabinet')).toBeTruthy();
    const current = screen.getByText('Cabinet', { selector: 'span' }).closest('li')!;
    expect(current.getAttribute('aria-current')).toBe('step');
    expect(screen.getByText('(terminée)', { exact: false })).toBeTruthy();
  });

  it('préfixe le bandeau par son type pour les lecteurs d’écran', () => {
    render(<Banner tone="danger" title="Sauvegarde ancienne" live="assertive" />);
    expect(screen.getByRole('alert').textContent).toContain('Important : Sauvegarde ancienne');
  });

  it('déplace le focus vers le contenu principal', async () => {
    render(
      <>
        <SkipLink />
        <main id="contenu" tabIndex={-1}>
          Contenu
        </main>
      </>,
    );
    await userEvent.click(screen.getByRole('link', { name: 'Aller au contenu principal' }));
    expect(document.activeElement?.id).toBe('contenu');
  });

  it('rend un lien de navigation ou un bouton', async () => {
    const { container } = render(
      <MemoryRouter>
        <BigAction to="/entree" icon="arrow-in" label="Entrée de stock" description="Livraison" />
        <BigAction icon="scan" label="Scanner" onClick={() => undefined} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /Entrée de stock/ }).getAttribute('href')).toBe(
      '/entree',
    );
    expect(screen.getByRole('button', { name: 'Scanner' })).toBeTruthy();
    expect(await axeViolations(container)).toEqual([]);
  });
});
