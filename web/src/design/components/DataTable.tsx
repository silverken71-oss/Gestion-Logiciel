import type { ReactElement, ReactNode } from 'react';
import { Icon } from '../icons/Icon.js';
import { MEDIA, useMediaQuery } from '../use-media-query.js';
import { CardList } from './CardList.js';
import { cx } from './cx.js';
import styles from './DataTable.module.css';

export interface Column<T> {
  key: string;
  header: string;
  /** Contenu de la cellule (défaut : `row[key]`). */
  render?: (row: T) => ReactNode;
  align?: 'start' | 'end' | 'center';
  sortable?: boolean;
  /** Colonne d'en-tête de ligne (`<th scope="row">`) et titre de la carte en mode mobile. */
  isRowHeader?: boolean;
  /** Masquée en mode cartes (ex. colonne redondante). */
  hideInCards?: boolean;
}

export interface SortState {
  key: string;
  desc: boolean;
}

export interface DataTableProps<T> {
  columns: ReadonlyArray<Column<T>>;
  rows: readonly T[];
  getRowKey: (row: T) => string | number;
  /** Légende du tableau (obligatoire pour l'accessibilité ; masquable visuellement). */
  caption: string;
  captionHidden?: boolean;
  sort?: SortState | null;
  onSortChange?: (sort: SortState) => void;
  /** Actions par ligne (boutons), affichées en dernière colonne / pied de carte. */
  rowActions?: (row: T) => ReactNode;
  /** Affiché si `rows` est vide (ex. `<EmptyState>`). */
  empty?: ReactNode;
  isLoading?: boolean;
  /** Force un mode (défaut : cartes sous 768 px, §7). */
  layout?: 'auto' | 'table' | 'cards';
}

function cellValue<T>(row: T, col: Column<T>): ReactNode {
  if (col.render) return col.render(row);
  const v = (row as Record<string, unknown>)[col.key];
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

/**
 * Tableau de données accessible : `<caption>`, en-têtes de ligne, tri annoncé (`aria-sort`)
 * par boutons d'en-tête. Sous 768 px, rendu automatique en cartes (`CardList`).
 */
export function DataTable<T>({
  columns,
  rows,
  getRowKey,
  caption,
  captionHidden = false,
  sort,
  onSortChange,
  rowActions,
  empty,
  isLoading = false,
  layout = 'auto',
}: DataTableProps<T>): ReactElement {
  const narrow = useMediaQuery(MEDIA.cards);
  const asCards = layout === 'cards' || (layout === 'auto' && narrow);

  if (isLoading && rows.length === 0) {
    return (
      <p className={styles.loading} role="status">
        Chargement…
      </p>
    );
  }
  if (rows.length === 0 && empty) return <>{empty}</>;

  if (asCards) {
    const titleCol = columns.find((c) => c.isRowHeader) ?? columns[0];
    return (
      <CardList
        label={caption}
        items={rows}
        getKey={getRowKey}
        renderTitle={(row) => (titleCol ? cellValue(row, titleCol) : null)}
        fields={columns
          .filter((c) => c !== titleCol && !c.hideInCards)
          .map((c) => ({ label: c.header, render: (row: T) => cellValue(row, c) }))}
        renderActions={rowActions}
      />
    );
  }

  const alignClass = (c: Column<T>): string | undefined =>
    c.align === 'end' ? styles.end : c.align === 'center' ? styles.center : undefined;

  return (
    <div className={styles.wrap}>
      <table className={styles.table} aria-busy={isLoading || undefined}>
        <caption className={cx(styles.caption, captionHidden && 'visually-hidden')}>
          {caption}
        </caption>
        <thead>
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key;
              const ariaSort = active ? (sort?.desc ? 'descending' : 'ascending') : undefined;
              return (
                <th key={c.key} scope="col" className={alignClass(c)} aria-sort={ariaSort}>
                  {c.sortable && onSortChange ? (
                    <button
                      type="button"
                      className={styles.sortButton}
                      onClick={() =>
                        onSortChange({ key: c.key, desc: active ? !sort?.desc : false })
                      }
                    >
                      {c.header}
                      <Icon
                        name={active ? (sort?.desc ? 'sort-desc' : 'sort-asc') : 'sort'}
                        size={18}
                      />
                      <span className="visually-hidden">
                        {active
                          ? sort?.desc
                            ? ' (tri décroissant, activer pour trier par ordre croissant)'
                            : ' (tri croissant, activer pour trier par ordre décroissant)'
                          : ' (activer pour trier)'}
                      </span>
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              );
            })}
            {rowActions && (
              <th scope="col" className={styles.end}>
                Actions
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={getRowKey(row)}>
              {columns.map((c) =>
                c.isRowHeader ? (
                  <th key={c.key} scope="row" className={alignClass(c)}>
                    {cellValue(row, c)}
                  </th>
                ) : (
                  <td key={c.key} className={alignClass(c)}>
                    {cellValue(row, c)}
                  </td>
                ),
              )}
              {rowActions && <td className={styles.end}>{rowActions(row)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
