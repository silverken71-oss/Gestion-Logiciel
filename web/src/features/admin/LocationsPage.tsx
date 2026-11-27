import { useState, type ReactElement } from 'react';
import { LOCATION_TYPES } from '@gestion-stock/shared/contracts/enums';
import type { LocationType } from '@gestion-stock/shared/contracts/enums';
import { useApi } from '../../api/api-context.js';
import { useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Button } from '../../design/components/Button.js';
import { PageHeader } from '../../design/components/Card.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { DataTable } from '../../design/components/DataTable.js';
import { Dialog } from '../../design/components/Dialog.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { Field } from '../../design/components/Field.js';
import { NumberField } from '../../design/components/NumberField.js';
import { Select } from '../../design/components/Select.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { useToast } from '../../design/components/Toast.js';
import { LOCATION_TYPE_LABELS, useLocations, type LocationItem } from '../common/lookups.js';
import { ErrorNote, QueryView } from '../common/QueryView.js';
import { useWriteGuard } from '../../offline/OfflineProvider.js';

const isKit = (t: LocationType): boolean => t === 'trousse_urgence' || t === 'trousse_visite';

/** Emplacements : salles, réserve, réfrigérateur, trousses (avec périodicité de contrôle). */
export function LocationsPage(): ReactElement {
  const guard = useWriteGuard();
  usePageTitle('Emplacements');
  const api = useApi();
  const toast = useToast();
  const [showArchived, setShowArchived] = useState(false);
  const query = useLocations(showArchived);
  const [editing, setEditing] = useState<LocationItem | 'new' | null>(null);
  const [name, setName] = useState('');
  const [type, setType] = useState<LocationType>('salle_soin');
  const [period, setPeriod] = useState<number | null>(null);

  const save = useMutation(() => {
    const checkPeriodDays = isKit(type) ? period : null;
    return editing === 'new' || editing === null
      ? api.call('createLocation', { body: { name: name.trim(), type, checkPeriodDays } })
      : api.call('updateLocation', {
          params: { id: editing.id },
          body: { name: name.trim(), type, checkPeriodDays },
        });
  });
  const archive = useMutation((l: LocationItem) =>
    api.call('updateLocation', { params: { id: l.id }, body: { isArchived: !l.isArchived } }),
  );

  const open = (l: LocationItem | 'new'): void => {
    save.reset();
    setEditing(l);
    setName(l === 'new' ? '' : l.name);
    setType(l === 'new' ? 'salle_soin' : l.type);
    setPeriod(l === 'new' ? null : l.checkPeriodDays);
  };

  return (
    <>
      <PageHeader
        title="Emplacements"
        intro="Les endroits où le stock est rangé."
        actions={
          <Button
            disabled={guard.disabled}
            title={guard.reason}
            icon="plus"
            onClick={() => open('new')}
          >
            Nouvel emplacement
          </Button>
        }
      />
      <Checkbox
        label="Afficher les emplacements archivés"
        checked={showArchived}
        onChange={(e) => setShowArchived(e.target.checked)}
      />
      <ErrorNote error={archive.error} />
      <QueryView query={query}>
        {(locs) => (
          <DataTable
            caption="Emplacements"
            rows={locs}
            getRowKey={(l) => l.id}
            columns={[
              { key: 'name', header: 'Nom', isRowHeader: true },
              { key: 'type', header: 'Type', render: (l) => LOCATION_TYPE_LABELS[l.type] },
              {
                key: 'period',
                header: 'Contrôle',
                render: (l) => (l.checkPeriodDays ? `tous les ${l.checkPeriodDays} jours` : '—'),
              },
              {
                key: 'state',
                header: 'État',
                render: (l) => (
                  <StatusBadge
                    status={l.isArchived ? 'neutral' : 'ok'}
                    label={l.isArchived ? 'Archivé' : 'Actif'}
                  />
                ),
              },
            ]}
            rowActions={(l) => (
              <span className="cluster">
                <Button
                  disabled={guard.disabled}
                  title={guard.reason}
                  variant="secondary"
                  size="sm"
                  onClick={() => open(l)}
                >
                  {`Modifier ${l.name}`}
                </Button>
                <Button
                  disabled={guard.disabled}
                  title={guard.reason}
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void archive.run(l).then((r) => {
                      if (r) query.reload();
                    })
                  }
                >
                  {`${l.isArchived ? 'Réactiver' : 'Archiver'} ${l.name}`}
                </Button>
              </span>
            )}
            empty={
              <EmptyState
                title="Aucun emplacement"
                description="Créez au moins un emplacement pour pouvoir ranger du stock."
              />
            }
          />
        )}
      </QueryView>
      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Nouvel emplacement' : 'Modifier l’emplacement'}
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
                    toast.show({ title: 'Emplacement enregistré' });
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
        <Select
          label="Type"
          value={type}
          onChange={(e) => setType(e.target.value as LocationType)}
          options={LOCATION_TYPES.map((t) => ({ value: t, label: LOCATION_TYPE_LABELS[t] }))}
        />
        {isKit(type) && (
          <NumberField
            label="Contrôle tous les (jours)"
            hint="Une alerte apparaît quand le contrôle est en retard."
            min={1}
            max={365}
            value={period}
            onChange={setPeriod}
          />
        )}
      </Dialog>
    </>
  );
}
