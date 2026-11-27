import { useState, type ReactElement } from 'react';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../components/Banner.js';
import { BigAction } from '../components/BigAction.js';
import { Button } from '../components/Button.js';
import { Card, PageHeader } from '../components/Card.js';
import { CardList } from '../components/CardList.js';
import { Checkbox, RadioGroup } from '../components/Checkbox.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { DataTable, type Column, type SortState } from '../components/DataTable.js';
import { DateField } from '../components/DateField.js';
import { Dialog } from '../components/Dialog.js';
import { EmptyState } from '../components/EmptyState.js';
import { Field } from '../components/Field.js';
import { NumberField } from '../components/NumberField.js';
import { Pagination } from '../components/Pagination.js';
import { Select } from '../components/Select.js';
import { MAIN_CONTENT_ID, SkipLink } from '../components/SkipLink.js';
import { StatusBadge } from '../components/StatusBadge.js';
import { STATUS_DEFS, type StatusKind } from '../components/status.js';
import { Stepper } from '../components/Stepper.js';
import { TextAreaField } from '../components/TextAreaField.js';
import { useToast } from '../components/Toast.js';
import { Icon } from '../icons/Icon.js';
import { ICON_PATHS, type IconName } from '../icons/paths.js';
import { readThemePreference, setThemePreference, type ThemePreference } from '../theme.js';
import styles from './ComponentCatalog.module.css';

interface DemoRow {
  id: number;
  name: string;
  qty: number;
  expiry: string;
  status: StatusKind;
  statusLabel?: string;
}

const ROWS: DemoRow[] = [
  { id: 1, name: 'Compresses stériles 10×10', qty: 42, expiry: '12/08/2027', status: 'ok' },
  { id: 2, name: 'Gel hydroalcoolique 500 ml', qty: 0, expiry: '—', status: 'out' },
  {
    id: 3,
    name: 'Vaccin grippe',
    qty: 6,
    expiry: '03/12/2026',
    status: 'expiring',
    statusLabel: 'Périme dans 6 j',
  },
  { id: 4, name: 'Seringues 5 ml', qty: 3, expiry: '30/01/2028', status: 'low' },
  { id: 5, name: 'Adrénaline 1 mg/ml', qty: 2, expiry: '20/11/2026', status: 'expired' },
];

const COLUMNS: ReadonlyArray<Column<DemoRow>> = [
  { key: 'name', header: 'Produit', isRowHeader: true, sortable: true },
  { key: 'qty', header: 'Quantité', align: 'end', sortable: true },
  { key: 'expiry', header: 'Péremption' },
  {
    key: 'status',
    header: 'État',
    render: (r) => <StatusBadge status={r.status} label={r.statusLabel} />,
  },
];

const TOKENS = [
  'bg',
  'surface',
  'surface-sunken',
  'text',
  'text-muted',
  'border',
  'border-strong',
  'primary',
  'primary-soft',
  'focus',
  'danger',
  'ok',
  'ok-bg',
  'low',
  'low-bg',
  'expiring',
  'expiring-bg',
  'critical',
  'critical-bg',
  'info',
  'info-bg',
  'neutral',
  'neutral-bg',
  'cold',
  'cold-bg',
] as const;

function sortRows(rows: DemoRow[], sort: SortState | null): DemoRow[] {
  if (!sort) return rows;
  const key = sort.key as 'name' | 'qty';
  const sorted = [...rows].sort((a, b) =>
    typeof a[key] === 'number'
      ? a[key] - (b[key] as number)
      : String(a[key]).localeCompare(String(b[key]), 'fr'),
  );
  return sort.desc ? sorted.reverse() : sorted;
}

/**
 * Catalogue du design system (§9.2 WP8) : chaque composant dans ses états principaux.
 * Sert de référence aux autres lots et de page de contrôle d'accessibilité (axe, clair/sombre).
 */
export function ComponentCatalog(): ReactElement {
  usePageTitle('Catalogue des composants');
  const toast = useToast();
  const [theme, setTheme] = useState<ThemePreference>(readThemePreference);
  const [qty, setQty] = useState<number | null>(1);
  const [date, setDate] = useState<string | null>('2027-03-05');
  const [note, setNote] = useState('');
  const [location, setLocation] = useState('');
  const [checked, setChecked] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [page, setPage] = useState(3);
  const [sort, setSort] = useState<SortState | null>({ key: 'name', desc: false });
  const [step, setStep] = useState(1);

  return (
    <div className={styles.page}>
      <SkipLink />
      <main id={MAIN_CONTENT_ID} tabIndex={-1}>
        <PageHeader
          title="Catalogue des composants"
          intro="Référence visuelle et d’accessibilité du design system : couleurs, typographie Atkinson Hyperlegible, composants et états."
          actions={
            <Button
              variant="secondary"
              icon={theme === 'dark' ? 'sun' : 'moon'}
              onClick={() => {
                const nextTheme = theme === 'dark' ? 'light' : 'dark';
                setTheme(nextTheme);
                setThemePreference(nextTheme);
              }}
            >
              {theme === 'dark' ? 'Passer en thème clair' : 'Passer en thème sombre'}
            </Button>
          }
        />

        <Card title="Couleurs">
          <ul className={styles.swatches}>
            {TOKENS.map((t) => (
              <li key={t} className={styles.swatch}>
                <span className={`${styles.chip} ${styles[`c-${t}`] ?? ''}`} aria-hidden="true" />
                <code>--color-{t}</code>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="États (couleur + icône + texte)">
          <div className="cluster">
            {(Object.keys(STATUS_DEFS) as StatusKind[]).map((s) => (
              <StatusBadge key={s} status={s} />
            ))}
            <StatusBadge status="expiring" label="Périme dans 6 j" size="lg" />
          </div>
        </Card>

        <Card title="Boutons">
          <div className="cluster">
            <Button icon="arrow-out">Sortir 3 boîtes</Button>
            <Button variant="secondary" icon="download">
              Exporter
            </Button>
            <Button variant="danger" icon="octagon">
              Annuler la sortie
            </Button>
            <Button variant="ghost">Plus tard</Button>
            <Button isLoading>Enregistrement…</Button>
            <Button disabled>Indisponible</Button>
            <Button size="sm" variant="secondary" icon="plus">
              Petit bouton
            </Button>
            <Button variant="secondary" icon="search" iconOnly>
              Rechercher
            </Button>
          </div>
        </Card>

        <Card title="Gros boutons d’action">
          <div className={styles.grid}>
            <BigAction
              icon="arrow-in"
              tone="in"
              label="Entrée de stock"
              description="Réceptionner une livraison"
              onClick={() => toast.show({ title: 'Entrée de stock' })}
            />
            <BigAction
              icon="arrow-out"
              tone="out"
              label="Sortie de stock"
              description="Soin, casse, périmé"
              onClick={() => toast.show({ title: 'Sortie de stock' })}
            />
            <BigAction
              icon="scan"
              label="Scanner"
              shortcut="F2"
              onClick={() => toast.show({ title: 'Scanner' })}
            />
            <BigAction icon="clipboard" tone="neutral" label="Inventaire" disabled />
          </div>
        </Card>

        <Card title="Champs de saisie">
          <Field
            label="Nom du produit"
            hint="Tel qu’écrit sur la boîte."
            required
            defaultValue="Compresses stériles"
          />
          <Field
            label="Identifiant"
            error="Cet identifiant est déjà utilisé : choisissez-en un autre."
            defaultValue="martin"
          />
          <Field
            label="Mot de passe"
            type="password"
            revealable
            autoComplete="new-password"
            defaultValue=""
          />
          <NumberField
            label="Quantité"
            unit="boîtes"
            min={1}
            max={999}
            value={qty}
            onChange={setQty}
            required
          />
          <DateField label="Date de péremption" value={date} onChange={setDate} />
          <Select
            label="Emplacement"
            placeholder="Choisir un emplacement…"
            options={[
              { value: '1', label: 'Salle de soins' },
              { value: '2', label: 'Réserve' },
              { value: '3', label: 'Réfrigérateur' },
            ]}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
          <TextAreaField
            label="Note"
            patientWarning
            maxLength={140}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <Checkbox
            label="Produit de la chaîne du froid"
            hint="À conserver entre 2 et 8 °C."
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
          />
          <RadioGroup
            legend="Motif de sortie"
            name="motif"
            value="SOIN"
            onChange={() => undefined}
            options={[
              { value: 'SOIN', label: 'Soin' },
              { value: 'PERIME', label: 'Périmé' },
              { value: 'CASSE', label: 'Casse' },
            ]}
          />
        </Card>

        <Card title="Bandeaux">
          <Banner tone="info" title="Information">
            <p>La sauvegarde automatique a lieu chaque nuit à 2 h 30.</p>
          </Banner>
          <Banner tone="success" title="Sortie enregistrée" />
          <Banner tone="warning" title="Dernière sauvegarde externe il y a 9 jours">
            <p>Branchez la clé USB de sauvegarde.</p>
          </Banner>
          <Banner
            tone="danger"
            title="Accès depuis Internet détecté"
            actions={
              <Button size="sm" variant="secondary">
                Voir les détails
              </Button>
            }
          >
            <p>Le serveur a une adresse publique.</p>
          </Banner>
        </Card>

        <Card title="Tableau de données (cartes sous 768 px)">
          <DataTable
            caption="Produits (exemple)"
            columns={COLUMNS}
            rows={sortRows(ROWS, sort)}
            getRowKey={(r) => r.id}
            sort={sort}
            onSortChange={setSort}
            rowActions={(r) => (
              <Button size="sm" variant="secondary" icon="arrow-out">
                {`Sortir ${r.name}`}
              </Button>
            )}
          />
          <Pagination
            page={page}
            pageSize={50}
            total={612}
            onPageChange={setPage}
            itemLabel="produits"
          />
        </Card>

        <Card title="Liste de cartes">
          <CardList
            label="Alertes (exemple)"
            items={ROWS.slice(1, 3)}
            getKey={(r) => r.id}
            renderTitle={(r) => r.name}
            fields={[
              {
                label: 'État',
                render: (r) => <StatusBadge status={r.status} label={r.statusLabel} />,
              },
              { label: 'Quantité', render: (r) => r.qty },
            ]}
          />
        </Card>

        <Card title="Étapes">
          <Stepper
            steps={['Compte', 'Cabinet', 'Emplacements', 'Code de récupération']}
            current={step}
          />
          <div className="cluster">
            <Button
              variant="secondary"
              size="sm"
              disabled={step === 0}
              onClick={() => setStep(step - 1)}
            >
              Étape précédente
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={step === 3}
              onClick={() => setStep(step + 1)}
            >
              Étape suivante
            </Button>
          </div>
        </Card>

        <Card title="État vide">
          <EmptyState
            title="Aucune alerte"
            description="Tout est en ordre : aucun produit périmé, en rupture ou à commander."
            icon="check-circle"
            headingLevel={3}
          />
        </Card>

        <Card title="Dialogues et notifications">
          <div className="cluster">
            <Button variant="secondary" onClick={() => setDialogOpen(true)}>
              Ouvrir un dialogue
            </Button>
            <Button variant="danger" onClick={() => setConfirmOpen(true)}>
              Annuler un mouvement…
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                toast.show({
                  title: 'Sortie enregistrée',
                  message: '3 boîtes de compresses',
                  action: { label: 'Annuler la sortie', onAction: () => undefined },
                })
              }
            >
              Notification de succès
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                toast.show({ tone: 'error', title: 'Stock insuffisant', message: '2 disponibles' })
              }
            >
              Notification d’erreur
            </Button>
          </div>
          <Dialog
            open={dialogOpen}
            onClose={() => setDialogOpen(false)}
            title="Choisir un lot"
            description="Le lot qui périme en premier est proposé."
            footer={<Button onClick={() => setDialogOpen(false)}>Valider</Button>}
          >
            <p>Contenu du dialogue.</p>
          </Dialog>
          <ConfirmDialog
            open={confirmOpen}
            title="Annuler cette sortie ?"
            message="Les 3 boîtes seront remises en stock. Cette annulation sera tracée dans le journal."
            confirmLabel="Annuler la sortie"
            cancelLabel="Garder la sortie"
            tone="danger"
            onCancel={() => setConfirmOpen(false)}
            onConfirm={() => {
              setConfirmOpen(false);
              toast.show({ title: 'Sortie annulée' });
            }}
          />
        </Card>

        <Card title="Icônes">
          <ul className={styles.icons}>
            {(Object.keys(ICON_PATHS) as IconName[]).map((name) => (
              <li key={name}>
                <Icon name={name} />
                <code>{name}</code>
              </li>
            ))}
          </ul>
        </Card>
      </main>
    </div>
  );
}
