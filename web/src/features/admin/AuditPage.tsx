import { useState, type ReactElement } from 'react';
import { AUDIT_ACTIONS } from '@gestion-stock/shared/contracts/enums';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { PageHeader } from '../../design/components/Card.js';
import { ConfirmDialog } from '../../design/components/ConfirmDialog.js';
import { DataTable } from '../../design/components/DataTable.js';
import { DateField } from '../../design/components/DateField.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { Pagination } from '../../design/components/Pagination.js';
import { Select } from '../../design/components/Select.js';
import { useToast } from '../../design/components/Toast.js';
import { formatDateTime } from '../../i18n/format.js';
import common from '../common/common.module.css';
import { ErrorNote, LoadError } from '../common/QueryView.js';
import { useUrlParams } from '../common/url-state.js';
import { useWriteGuard } from '../../offline/OfflineProvider.js';

const DATA_MAX = 160;

function summarize(data: Record<string, unknown>): string {
  const s = JSON.stringify(data);
  if (s === '{}') return '';
  return s.length > DATA_MAX ? `${s.slice(0, DATA_MAX)}…` : s;
}

/** Journal d'audit : consultation filtrée, vérification de la chaîne, purge. */
export function AuditPage(): ReactElement {
  const guard = useWriteGuard();
  usePageTitle('Journal d’audit');
  const api = useApi();
  const toast = useToast();
  const url = useUrlParams();
  const action = AUDIT_ACTIONS.find((a) => a === url.get('action'));
  const list = useApiQuery('listAudit', {
    query: {
      action,
      from: url.get('du') || undefined,
      to: url.get('au') || undefined,
      page: url.page,
      pageSize: 50,
    },
  });
  const [verified, setVerified] = useState<RouteResponse<'verifyAudit'> | null>(null);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const verify = useMutation(async () => {
    setVerified(null);
    const r = await api.call('verifyAudit');
    setVerified(r);
    return r;
  });
  const purge = useMutation(() => api.call('purgeAudit', { body: { confirm: true } }));

  return (
    <>
      <PageHeader
        title="Journal d’audit"
        intro="Trace infalsifiable de toutes les actions importantes."
        actions={
          <Button
            disabled={guard.disabled}
            title={guard.reason}
            icon="shield"
            isLoading={verify.isPending}
            onClick={() => void verify.run()}
          >
            Vérifier l’intégrité
          </Button>
        }
      />
      <ErrorNote error={verify.error} title="Vérification impossible" />
      {verified && (
        <Banner
          tone={verified.ok ? 'success' : 'danger'}
          title={verified.ok ? 'Journal intègre' : 'Anomalie détectée'}
          live="polite"
        >
          <p>
            {verified.ok
              ? `${verified.checked} entrée(s) vérifiée(s) : aucune modification détectée.`
              : `La chaîne est rompue à l’entrée n° ${verified.firstBrokenId ?? '?'}. Le journal a été modifié ou endommagé : prévenez votre prestataire.`}
          </p>
        </Banner>
      )}
      <form
        role="search"
        aria-label="Filtrer le journal"
        className={common.filters}
        onSubmit={(e) => e.preventDefault()}
      >
        <Select
          label="Action"
          placeholder="Toutes"
          value={action ?? ''}
          onChange={(e) => url.set({ action: e.target.value })}
          options={AUDIT_ACTIONS.map((a) => ({ value: a, label: a }))}
        />
        <DateField
          label="Du"
          hint={undefined}
          value={url.get('du') || null}
          onChange={(v) => url.set({ du: v })}
        />
        <DateField
          label="Au"
          hint={undefined}
          value={url.get('au') || null}
          onChange={(v) => url.set({ au: v })}
        />
      </form>
      {list.error && list.data === undefined ? (
        <LoadError error={list.error} onRetry={list.reload} />
      ) : (
        <>
          <DataTable
            caption="Entrées du journal d’audit"
            isLoading={list.isLoading}
            rows={list.data?.items ?? []}
            getRowKey={(e) => e.id}
            columns={[
              { key: 'ts', header: 'Date', isRowHeader: true, render: (e) => formatDateTime(e.ts) },
              { key: 'user', header: 'Utilisateur', render: (e) => e.userDisplayName ?? 'Système' },
              {
                key: 'action',
                header: 'Action',
                render: (e) => <span className="mono">{e.action}</span>,
              },
              {
                key: 'entity',
                header: 'Objet',
                render: (e) => (e.entityType ? `${e.entityType} ${e.entityId ?? ''}` : '—'),
              },
              { key: 'ip', header: 'Adresse', render: (e) => e.ip ?? '—' },
              {
                key: 'data',
                header: 'Détail',
                render: (e) => <code className={common.codeBlock}>{summarize(e.data)}</code>,
              },
            ]}
            empty={
              <EmptyState
                icon="list"
                title="Aucune entrée"
                description="Aucune entrée ne correspond à ces filtres."
              />
            }
          />
          {list.data && list.data.total > 0 && (
            <Pagination
              page={list.data.page}
              pageSize={list.data.pageSize}
              total={list.data.total}
              itemLabel="entrées"
              onPageChange={url.setPage}
            />
          )}
        </>
      )}
      <h2>Purge</h2>
      <p className="text-muted">
        Supprime les entrées plus anciennes que la durée de conservation réglée dans Paramètres.
      </p>
      <Button
        disabled={guard.disabled}
        title={guard.reason}
        variant="danger"
        onClick={() => setPurgeOpen(true)}
      >
        Purger les anciennes entrées
      </Button>
      <ConfirmDialog
        open={purgeOpen}
        title="Purger le journal d’audit ?"
        message="Les entrées plus anciennes que la durée de conservation seront supprimées définitivement."
        confirmLabel="Purger définitivement"
        tone="danger"
        error={purge.error?.message}
        onCancel={() => setPurgeOpen(false)}
        onConfirm={async () => {
          const r = await purge.run();
          if (r) {
            setPurgeOpen(false);
            toast.show({ title: 'Journal purgé', message: `${r.purged} entrée(s) supprimée(s).` });
            list.reload();
          }
        }}
      />
    </>
  );
}
