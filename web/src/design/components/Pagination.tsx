import type { ReactElement } from 'react';
import { formatNumber } from '../../i18n/format.js';
import { Button } from './Button.js';
import styles from './Pagination.module.css';

export interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  /** Nom des éléments au pluriel (« produits »). */
  itemLabel?: string;
}

/** Pages visibles : première, dernière et voisines de la page courante (`null` = ellipse). */
export function pageWindow(page: number, pageCount: number): Array<number | null> {
  const pages = new Set([1, pageCount, page - 1, page, page + 1]);
  const sorted = [...pages].filter((p) => p >= 1 && p <= pageCount).sort((a, b) => a - b);
  const out: Array<number | null> = [];
  for (const p of sorted) {
    const prev = out[out.length - 1];
    if (typeof prev === 'number' && p - prev > 1) out.push(null);
    out.push(p);
  }
  return out;
}

/** Pagination des listes (`{ items, total, page, pageSize }`, §4.1). */
export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  itemLabel = 'éléments',
}: PaginationProps): ReactElement | null {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  return (
    <nav aria-label="Pagination" className={styles.pagination}>
      <p className={styles.range}>
        {total === 0
          ? `Aucun ${itemLabel.replace(/s$/, '')}`
          : `${formatNumber(first)} à ${formatNumber(last)} sur ${formatNumber(total)} ${itemLabel}`}
      </p>
      {pageCount > 1 && (
        <ul className={styles.controls}>
          <li>
            <Button
              variant="secondary"
              size="sm"
              icon="chevron-left"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
            >
              Précédente
            </Button>
          </li>
          {pageWindow(page, pageCount).map((p, i) =>
            p === null ? (
              <li key={`gap${i}`} aria-hidden="true">
                …
              </li>
            ) : (
              <li key={p}>
                <Button
                  variant={p === page ? 'primary' : 'ghost'}
                  size="sm"
                  className={styles.page}
                  aria-current={p === page ? 'page' : undefined}
                  aria-label={`Page ${p}`}
                  onClick={() => onPageChange(p)}
                >
                  {String(p)}
                </Button>
              </li>
            ),
          )}
          <li>
            <Button
              variant="secondary"
              size="sm"
              icon="chevron-right"
              iconPosition="end"
              disabled={page >= pageCount}
              onClick={() => onPageChange(page + 1)}
            >
              Suivante
            </Button>
          </li>
        </ul>
      )}
    </nav>
  );
}
