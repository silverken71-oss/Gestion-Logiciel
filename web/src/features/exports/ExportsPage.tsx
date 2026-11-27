import { useState, type ReactElement } from 'react';
import { usePageTitle } from '../../app/page-title.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { DateField } from '../../design/components/DateField.js';
import { Select } from '../../design/components/Select.js';
import { useCurrentUser } from '../../session/session-context.js';
import { ExportButtons } from '../common/ExportButtons.js';
import { useCategories, useLocationOptions } from '../common/lookups.js';

/** Exports : états du stock, péremptions, commandes ; mouvements et audit pour l'administrateur. */
export function ExportsPage(): ReactElement {
  usePageTitle('Exports');
  const isAdmin = useCurrentUser().user.role === 'admin';
  const { options: locationOpts } = useLocationOptions();
  const categories = useCategories();
  const [locationId, setLocationId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const stockFilters = { locationId, categoryId };
  const period = { from, to };
  return (
    <>
      <PageHeader
        title="Exports"
        intro="Téléchargez des états en PDF (impression), Excel ou CSV. Les comptes rendus d’inventaire et de contrôle de trousse se téléchargent depuis leur écran."
      />
      <Card title="État du stock">
        <Select
          label="Emplacement"
          placeholder="Tous"
          value={locationId}
          onChange={(e) => setLocationId(e.target.value)}
          options={locationOpts}
        />
        <Select
          label="Catégorie"
          placeholder="Toutes"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          options={(categories.data ?? [])
            .filter((c) => !c.isArchived)
            .map((c) => ({ value: String(c.id), label: c.name }))}
        />
        <ExportButtons report="stock" subject="l’état du stock" filters={stockFilters} />
      </Card>
      <Card title="Péremptions">
        <p className="text-muted">Lots classés par date de péremption.</p>
        <ExportButtons report="expiry" subject="l’état des péremptions" />
      </Card>
      <Card title="Liste à commander">
        <p className="text-muted">Produits sous leur seuil, par fournisseur.</p>
        <ExportButtons report="orders" subject="la liste à commander" />
      </Card>
      {isAdmin && (
        <>
          <Card title="Mouvements et journal d’audit (administrateur)">
            <DateField label="Du" hint={undefined} value={from} onChange={setFrom} />
            <DateField label="Au" hint={undefined} value={to} onChange={setTo} />
            <h3>Mouvements de stock</h3>
            <ExportButtons report="movements" subject="les mouvements de stock" filters={period} />
            <h3>Journal d’audit</h3>
            <ExportButtons report="audit" subject="le journal d’audit" filters={period} />
          </Card>
        </>
      )}
    </>
  );
}
