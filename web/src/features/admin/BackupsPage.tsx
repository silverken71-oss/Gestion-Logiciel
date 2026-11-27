import { useState, type ReactElement } from 'react';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import { ApiError } from '../../api/errors.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { DataTable } from '../../design/components/DataTable.js';
import { Dialog } from '../../design/components/Dialog.js';
import { Field } from '../../design/components/Field.js';
import { FileField } from '../../design/components/FileField.js';
import { NumberField } from '../../design/components/NumberField.js';
import { useToast } from '../../design/components/Toast.js';
import { formatDateTime } from '../../i18n/format.js';
import common from '../common/common.module.css';
import { saveBlob } from '../common/helpers.js';
import { ErrorNote, QueryView } from '../common/QueryView.js';
import { useWriteGuard } from '../../offline/OfflineProvider.js';

type BackupSettings = RouteResponse<'getBackupSettings'>;

const formatSize = (bytes: number): string =>
  bytes >= 1_048_576
    ? `${(bytes / 1_048_576).toFixed(1).replace('.', ',')} Mo`
    : `${Math.max(1, Math.round(bytes / 1024))} Ko`;

function SettingsCard({
  initial,
  reload,
}: {
  initial: BackupSettings;
  reload: () => void;
}): ReactElement {
  const guard = useWriteGuard();
  const api = useApi();
  const toast = useToast();
  const [dir, setDir] = useState(initial.externalDir ?? '');
  const [keep, setKeep] = useState<number | null>(initial.keep);
  const [time, setTime] = useState(initial.dailyTime);
  const save = useMutation(() =>
    api.call('putBackupSettings', {
      body: {
        externalDir: dir.trim() === '' ? null : dir.trim(),
        keep: keep ?? initial.keep,
        dailyTime: time.trim(),
      },
    }),
  );
  return (
    <Card title="Sauvegarde automatique">
      <p className="text-muted">
        {initial.lastBackupAt
          ? `Dernière sauvegarde : ${formatDateTime(initial.lastBackupAt)}.`
          : 'Aucune sauvegarde pour l’instant.'}
        {initial.lastExternalCopyAt &&
          ` Dernière copie externe : ${formatDateTime(initial.lastExternalCopyAt)}.`}
      </p>
      <Field
        label="Heure de la sauvegarde quotidienne"
        hint="Format HH:MM."
        value={time}
        error={save.error?.fieldError('dailyTime')}
        onChange={(e) => setTime(e.target.value)}
      />
      <NumberField
        label="Nombre de sauvegardes conservées"
        min={1}
        max={90}
        value={keep}
        onChange={setKeep}
      />
      <Field
        label="Dossier de copie externe (facultatif)"
        hint="Dossier d’un disque ou d’une clé USB branché au serveur. Les sauvegardes y sont copiées."
        value={dir}
        error={save.error?.fieldError('externalDir')}
        onChange={(e) => setDir(e.target.value)}
      />
      <ErrorNote error={save.error} title="Réglages non enregistrés" />
      <Button
        disabled={guard.disabled}
        title={guard.reason}
        icon="check"
        isLoading={save.isPending}
        onClick={() =>
          void save.run().then((r) => {
            if (r) {
              toast.show({ title: 'Réglages de sauvegarde enregistrés' });
              reload();
            }
          })
        }
      >
        Enregistrer
      </Button>
    </Card>
  );
}

function RestoreCard({ onRestored }: { onRestored: () => void }): ReactElement {
  const guard = useWriteGuard();
  const api = useApi();
  const [file, setFile] = useState<File | null>(null);
  const [staged, setStaged] = useState<RouteResponse<'uploadRestore'> | null>(null);
  const [code, setCode] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [open, setOpen] = useState(false);
  const [restored, setRestored] = useState(false);
  const upload = useMutation(async () => {
    const r = await api.call('uploadRestore', { body: file!, timeoutMs: 600_000 });
    setStaged(r);
    return r;
  });
  const apply = useMutation(async () => {
    await api.call('applyRestore', {
      params: { stagingId: staged!.stagingId },
      body: { recoveryCode: code, confirm: true },
    });
    return true;
  });

  if (restored) {
    return (
      <Banner tone="success" title="Sauvegarde restaurée" live="polite">
        <p>Les données ont été remplacées. Rechargez la page et reconnectez-vous.</p>
        <Button onClick={() => window.location.assign('/')}>Recharger</Button>
      </Banner>
    );
  }
  return (
    <Card title="Restaurer une sauvegarde">
      <Banner tone="warning" title="Attention">
        <p>La restauration remplace toutes les données actuelles par celles de la sauvegarde.</p>
      </Banner>
      <FileField
        label="Fichier de sauvegarde (.gsbak)"
        accept=".gsbak"
        onChange={(f) => {
          setFile(f);
          setStaged(null);
        }}
      />
      <ErrorNote error={upload.error} title="Fichier refusé" />
      <Button
        title={guard.reason}
        variant="secondary"
        icon="arrow-in"
        isLoading={upload.isPending}
        disabled={guard.disabled || !file}
        onClick={() => void upload.run()}
      >
        Vérifier le fichier
      </Button>
      {staged && (
        <>
          <Banner tone="info" title="Sauvegarde reconnue" live="polite">
            <p>
              Cabinet « {staged.cabinetName} », créée le {formatDateTime(staged.createdAt)} (version{' '}
              {staged.appVersion}).
            </p>
          </Banner>
          <Button
            disabled={guard.disabled}
            title={guard.reason}
            variant="danger"
            onClick={() => setOpen(true)}
          >
            Restaurer cette sauvegarde
          </Button>
        </>
      )}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Restaurer la sauvegarde ?"
        tone="danger"
        description="Toutes les données actuelles seront remplacées. Cette action est irréversible."
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Annuler
            </Button>
            <Button
              title={guard.reason}
              variant="danger"
              isLoading={apply.isPending}
              disabled={guard.disabled || !confirm || code.trim() === ''}
              onClick={() =>
                void apply.run().then((ok) => {
                  if (ok) {
                    setOpen(false);
                    setRestored(true);
                    onRestored();
                  }
                })
              }
            >
              Remplacer les données
            </Button>
          </>
        }
      >
        <ErrorNote error={apply.error} />
        <Field
          label="Code de récupération"
          hint="Les 25 caractères remis à l’installation, au format XXXXX-XXXXX-XXXXX-XXXXX-XXXXX."
          value={code}
          autoComplete="off"
          onChange={(e) => setCode(e.target.value)}
        />
        <Checkbox
          label="Je comprends que les données actuelles seront perdues"
          checked={confirm}
          onChange={(e) => setConfirm(e.target.checked)}
        />
      </Dialog>
    </Card>
  );
}

function RotateCard(): ReactElement {
  const guard = useWriteGuard();
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const rotate = useMutation(() =>
    api.call('rotateRecoveryCode', { body: { currentPassword: password } }),
  );
  return (
    <Card title="Code de récupération">
      <p>
        Ce code est nécessaire pour restaurer une sauvegarde. Générez-en un nouveau si vous l’avez
        perdu ou divulgué.
      </p>
      <Button
        disabled={guard.disabled}
        title={guard.reason}
        variant="secondary"
        icon="key"
        onClick={() => {
          setOpen(true);
          setPassword('');
          rotate.reset();
        }}
      >
        Générer un nouveau code
      </Button>
      {code && (
        <Banner tone="warning" title="Notez ce code maintenant" live="polite">
          <p>Il ne sera plus jamais affiché. Conservez-le hors du poste serveur.</p>
          <p className={common.recoveryCode}>{code}</p>
          <Button variant="secondary" size="sm" onClick={() => setCode(null)}>
            J’ai noté le code
          </Button>
        </Banner>
      )}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Nouveau code de récupération"
        description="L’ancien code ne fonctionnera plus. Confirmez avec votre mot de passe."
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Annuler
            </Button>
            <Button
              title={guard.reason}
              isLoading={rotate.isPending}
              disabled={guard.disabled || password === ''}
              onClick={() =>
                void rotate.run().then((r) => {
                  if (r) {
                    setCode(r.recoveryCode);
                    setOpen(false);
                  }
                })
              }
            >
              Générer le code
            </Button>
          </>
        }
      >
        <ErrorNote error={rotate.error} />
        <Field
          label="Votre mot de passe"
          type="password"
          revealable
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Dialog>
    </Card>
  );
}

/** Sauvegardes : réglages, liste, création, téléchargement, restauration, code de récupération. */
export function BackupsPage(): ReactElement {
  const guard = useWriteGuard();
  usePageTitle('Sauvegardes');
  const api = useApi();
  const toast = useToast();
  const settings = useApiQuery('getBackupSettings');
  const list = useApiQuery('listBackups');
  const create = useMutation(() => api.call('createBackup', { timeoutMs: 120_000 }));
  const [dlError, setDlError] = useState<ApiError | null>(null);

  const download = async (name: string): Promise<void> => {
    setDlError(null);
    try {
      const { blob } = await api.download('downloadBackup', {
        params: { name },
        timeoutMs: 600_000,
      });
      saveBlob(blob, name);
    } catch (e) {
      setDlError(e instanceof ApiError ? e : new ApiError('UNEXPECTED_RESPONSE', 0));
    }
  };

  return (
    <>
      <PageHeader
        title="Sauvegardes"
        intro="Les sauvegardes sont chiffrées. Gardez-en une copie hors du poste serveur."
        actions={
          <Button
            disabled={guard.disabled}
            title={guard.reason}
            icon="shield"
            isLoading={create.isPending}
            onClick={() =>
              void create.run().then((r) => {
                if (r) {
                  toast.show({ title: 'Sauvegarde créée', message: r.name });
                  list.reload();
                  settings.reload();
                }
              })
            }
          >
            Sauvegarder maintenant
          </Button>
        }
      />
      <ErrorNote error={create.error ?? dlError} title="Opération impossible" />
      <Card title="Sauvegardes disponibles">
        <QueryView query={list}>
          {(files) => (
            <DataTable
              caption="Sauvegardes disponibles"
              captionHidden
              rows={files}
              getRowKey={(f) => `${f.location}-${f.name}`}
              columns={[
                {
                  key: 'name',
                  header: 'Fichier',
                  isRowHeader: true,
                  render: (f) => <span className="mono">{f.name}</span>,
                },
                { key: 'createdAt', header: 'Date', render: (f) => formatDateTime(f.createdAt) },
                {
                  key: 'location',
                  header: 'Lieu',
                  render: (f) => (f.location === 'local' ? 'Poste serveur' : 'Copie externe'),
                },
                {
                  key: 'sizeBytes',
                  header: 'Taille',
                  align: 'end',
                  render: (f) => formatSize(f.sizeBytes),
                },
              ]}
              rowActions={(f) => (
                <Button
                  variant="secondary"
                  size="sm"
                  icon="download"
                  onClick={() => void download(f.name)}
                >
                  {`Télécharger ${f.name}`}
                </Button>
              )}
              empty={<p className="text-muted">Aucune sauvegarde pour l’instant.</p>}
            />
          )}
        </QueryView>
      </Card>
      <QueryView query={settings}>
        {(s) => <SettingsCard initial={s} reload={settings.reload} />}
      </QueryView>
      <RestoreCard onRestored={list.reload} />
      <RotateCard />
    </>
  );
}
