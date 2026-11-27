import { useState, type ReactElement } from 'react';
import { useApi } from '../../api/api-context.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Button } from '../../design/components/Button.js';
import { PageHeader } from '../../design/components/Card.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { DataTable } from '../../design/components/DataTable.js';
import { Dialog } from '../../design/components/Dialog.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { Field } from '../../design/components/Field.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { useToast } from '../../design/components/Toast.js';
import type { CategoryItem } from '../common/lookups.js';
import { ErrorNote, QueryView } from '../common/QueryView.js';
import { useWriteGuard } from '../../offline/OfflineProvider.js';

/** Catégories de produits : nom et réglages par défaut du suivi lot / péremption. */
export function CategoriesPage(): ReactElement {
  const guard = useWriteGuard();
  usePageTitle('Catégories');
  const api = useApi();
  const toast = useToast();
  const query = useApiQuery('listCategories');
  const [editing, setEditing] = useState<CategoryItem | 'new' | null>(null);
  const [name, setName] = useState('');
  const [tracksLot, setTracksLot] = useState(false);
  const [expiryRequired, setExpiryRequired] = useState(false);

  const save = useMutation(() =>
    editing === 'new' || editing === null
      ? api.call('createCategory', {
          body: {
            name: name.trim(),
            defaultTracksLot: tracksLot,
            defaultExpiryRequired: expiryRequired,
          },
        })
      : api.call('updateCategory', {
          params: { id: editing.id },
          body: {
            name: name.trim(),
            defaultTracksLot: tracksLot,
            defaultExpiryRequired: expiryRequired,
          },
        }),
  );
  const archive = useMutation((c: CategoryItem) =>
    api.call('updateCategory', { params: { id: c.id }, body: { isArchived: !c.isArchived } }),
  );

  const open = (c: CategoryItem | 'new'): void => {
    save.reset();
    setEditing(c);
    setName(c === 'new' ? '' : c.name);
    setTracksLot(c === 'new' ? false : c.defaultTracksLot);
    setExpiryRequired(c === 'new' ? false : c.defaultExpiryRequired);
  };

  return (
    <>
      <PageHeader
        title="Catégories"
        intro="Regroupent les produits (consommables, médicaments, matériel…)."
        actions={
          <Button
            disabled={guard.disabled}
            title={guard.reason}
            icon="plus"
            onClick={() => open('new')}
          >
            Nouvelle catégorie
          </Button>
        }
      />
      <ErrorNote error={archive.error} />
      <QueryView query={query}>
        {(cats) => (
          <DataTable
            caption="Catégories"
            rows={cats}
            getRowKey={(c) => c.id}
            columns={[
              { key: 'name', header: 'Nom', isRowHeader: true },
              {
                key: 'lot',
                header: 'Suivi par lot par défaut',
                render: (c) => (c.defaultTracksLot ? 'Oui' : 'Non'),
              },
              {
                key: 'exp',
                header: 'Péremption obligatoire par défaut',
                render: (c) => (c.defaultExpiryRequired ? 'Oui' : 'Non'),
              },
              {
                key: 'state',
                header: 'État',
                render: (c) => (
                  <StatusBadge
                    status={c.isArchived ? 'neutral' : 'ok'}
                    label={c.isArchived ? 'Archivée' : 'Active'}
                  />
                ),
              },
            ]}
            rowActions={(c) => (
              <span className="cluster">
                <Button
                  disabled={guard.disabled}
                  title={guard.reason}
                  variant="secondary"
                  size="sm"
                  onClick={() => open(c)}
                >
                  {`Modifier ${c.name}`}
                </Button>
                <Button
                  disabled={guard.disabled}
                  title={guard.reason}
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void archive.run(c).then((r) => {
                      if (r) query.reload();
                    })
                  }
                >
                  {`${c.isArchived ? 'Réactiver' : 'Archiver'} ${c.name}`}
                </Button>
              </span>
            )}
            empty={
              <EmptyState
                title="Aucune catégorie"
                description="Créez une première catégorie pour classer vos produits."
              />
            }
          />
        )}
      </QueryView>
      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Nouvelle catégorie' : 'Modifier la catégorie'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              Annuler
            </Button>
            <Button
              title={guard.reason}
              isLoading={save.isPending}
              disabled={guard.disabled || name.trim() === ''}
              onClick={() =>
                void save.run().then((r) => {
                  if (r) {
                    setEditing(null);
                    toast.show({ title: 'Catégorie enregistrée' });
                    query.reload();
                  }
                })
              }
            >
              Enregistrer
            </Button>
          </>
        }
      >
        <ErrorNote error={save.error} />
        <Field
          label="Nom"
          required
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Checkbox
          label="Suivi par lot par défaut"
          checked={tracksLot}
          onChange={(e) => setTracksLot(e.target.checked)}
        />
        <Checkbox
          label="Date de péremption obligatoire par défaut"
          checked={expiryRequired}
          onChange={(e) => setExpiryRequired(e.target.checked)}
        />
      </Dialog>
    </>
  );
}
