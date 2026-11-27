import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import { ApiError } from '../../api/errors.js';
import { useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { DataTable } from '../../design/components/DataTable.js';
import { FileField } from '../../design/components/FileField.js';
import { useToast } from '../../design/components/Toast.js';
import { saveBlob } from '../common/helpers.js';
import { ErrorNote } from '../common/QueryView.js';
import { useWriteGuard } from '../../offline/OfflineProvider.js';

type Report = Extract<RouteResponse<'importProducts'>, { mode: 'dry-run' }>;

const MAX_BYTES = 2 * 1024 * 1024;

/** Import de produits depuis un fichier CSV : vérification à blanc, puis import. */
export function ImportPage(): ReactElement {
  const guard = useWriteGuard();
  usePageTitle('Import de produits');
  const api = useApi();
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [imported, setImported] = useState<number | null>(null);
  const [templateError, setTemplateError] = useState<ApiError | null>(null);

  const pick = (f: File | null): void => {
    setFile(f);
    setText(null);
    setReport(null);
    setImported(null);
    setFileError(null);
    if (!f) return;
    if (f.size > MAX_BYTES) {
      setFileError('Ce fichier dépasse 2 Mo. Découpez-le en plusieurs fichiers.');
      return;
    }
    void f.text().then(setText, () => setFileError('Ce fichier ne peut pas être lu.'));
  };

  const dryRun = useMutation(async () => {
    const r = await api.call('importProducts', { query: { mode: 'dry-run' }, body: text! });
    if (r.mode === 'dry-run') setReport(r);
    return r;
  });
  const commit = useMutation(async () => {
    const r = await api.call('importProducts', {
      query: { mode: 'commit', token: report!.token! },
      body: text!,
    });
    if (r.mode === 'commit') {
      setImported(r.imported);
      setReport(null);
      toast.show({ title: 'Import terminé', message: `${r.imported} produit(s) importé(s).` });
    }
    return r;
  });

  const downloadTemplate = async (): Promise<void> => {
    setTemplateError(null);
    try {
      const { blob, filename } = await api.download('importTemplate');
      saveBlob(blob, filename);
    } catch (e) {
      setTemplateError(e instanceof ApiError ? e : new ApiError('UNEXPECTED_RESPONSE', 0));
    }
  };

  return (
    <>
      <PageHeader
        title="Import de produits"
        intro="Ajoutez plusieurs produits d’un coup depuis un fichier CSV (tableur)."
      />
      <Card title="1. Préparer le fichier">
        <p>
          Téléchargez le modèle, remplissez-le dans votre tableur, puis enregistrez-le au format
          CSV.
        </p>
        <Button variant="secondary" icon="download" onClick={() => void downloadTemplate()}>
          Télécharger le modèle CSV
        </Button>
        <ErrorNote error={templateError} />
      </Card>
      <Card title="2. Vérifier le fichier">
        <FileField
          label="Fichier CSV"
          accept=".csv,text/csv"
          hint="2 Mo et 5 000 lignes au maximum."
          error={fileError}
          onChange={pick}
        />
        <ErrorNote error={dryRun.error} title="Vérification impossible" />
        <Button
          icon="check"
          isLoading={dryRun.isPending}
          disabled={!file || text === null || fileError !== null}
          onClick={() => void dryRun.run()}
        >
          Vérifier sans importer
        </Button>
      </Card>
      {report && (
        <Card title="3. Résultat de la vérification">
          {report.errors.length === 0 ? (
            <Banner tone="success" title="Fichier valide" live="polite">
              <p>
                {report.validRows} ligne(s) prête(s) à importer sur {report.totalRows}.
              </p>
            </Banner>
          ) : (
            <Banner
              tone="danger"
              title={`${report.errors.length} erreur(s) à corriger`}
              live="polite"
            >
              <p>Corrigez le fichier puis relancez la vérification. Rien n’a été importé.</p>
            </Banner>
          )}
          {report.errors.length > 0 && (
            <DataTable
              caption="Erreurs du fichier"
              rows={report.errors.slice(0, 200)}
              getRowKey={(e) => `${e.row}-${e.column ?? ''}-${e.message}`}
              columns={[
                { key: 'row', header: 'Ligne', isRowHeader: true },
                { key: 'column', header: 'Colonne', render: (e) => e.column ?? '—' },
                { key: 'message', header: 'Problème' },
              ]}
            />
          )}
          <ErrorNote error={commit.error} title="Import impossible" />
          {report.token && report.errors.length === 0 && (
            <Button
              disabled={guard.disabled}
              title={guard.reason}
              icon="arrow-in"
              isLoading={commit.isPending}
              onClick={() => void commit.run()}
            >
              {`Importer ${report.validRows} produit(s)`}
            </Button>
          )}
        </Card>
      )}
      {imported !== null && (
        <Banner tone="success" title="Import terminé" live="polite">
          <p>
            {imported} produit(s) importé(s). <Link to="/produits">Voir les produits</Link>
          </p>
        </Banner>
      )}
    </>
  );
}
