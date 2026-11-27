import { useState, type ReactElement } from 'react';
import type { QueryValue } from '../../api/client.js';
import { useApi } from '../../api/api-context.js';
import { ApiError } from '../../api/errors.js';
import { Button } from '../../design/components/Button.js';
import { saveBlob } from './helpers.js';
import { ErrorNote } from './QueryView.js';

const FORMATS = [
  { format: 'pdf', label: 'PDF' },
  { format: 'xlsx', label: 'Excel' },
  { format: 'csv', label: 'CSV' },
] as const;

export interface ExportButtonsProps {
  /** `stock`, `orders`, `expiry`, `movements`, `audit`, `inventory-12`, `kit-check-3`. */
  report: string;
  /** Filtres propres au rapport. */
  filters?: Record<string, QueryValue>;
  /** Nom du document pour les libellés (« la liste à commander »). */
  subject: string;
}

/** Boutons de téléchargement PDF / Excel / CSV d'un rapport. */
export function ExportButtons({ report, filters, subject }: ExportButtonsProps): ReactElement {
  const api = useApi();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const download = async (format: (typeof FORMATS)[number]['format']): Promise<void> => {
    setBusy(format);
    setError(null);
    try {
      const { blob, filename } = await api.download('exportReport', {
        params: { report },
        query: { ...filters, format },
        timeoutMs: 120_000,
      });
      saveBlob(blob, filename);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError('UNEXPECTED_RESPONSE', 0));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <div className="cluster" role="group" aria-label={`Télécharger ${subject}`}>
        {FORMATS.map((f) => (
          <Button
            key={f.format}
            variant="secondary"
            icon="download"
            isLoading={busy === f.format}
            disabled={busy !== null}
            onClick={() => void download(f.format)}
          >
            {`${f.label}`}
            <span className="visually-hidden"> : télécharger {subject}</span>
          </Button>
        ))}
      </div>
      <ErrorNote error={error} title="Téléchargement impossible" />
    </div>
  );
}
