import { useEffect, useState, type ReactElement } from 'react';
import { useParams } from 'react-router';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { DataTable } from '../../design/components/DataTable.js';
import { Field } from '../../design/components/Field.js';
import { NumberField } from '../../design/components/NumberField.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { useToast } from '../../design/components/Toast.js';
import { formatDate, formatDateTime } from '../../i18n/format.js';
import { useCurrentUser } from '../../session/session-context.js';
import { useOffline, useWriteGuard } from '../../offline/OfflineProvider.js';
import common from '../common/common.module.css';
import { ExportButtons } from '../common/ExportButtons.js';
import { ProductFinder } from '../common/ProductFinder.js';
import { ErrorNote, QueryView } from '../common/QueryView.js';

type Prep = RouteResponse<'prepareKitCheck'>;

function CheckCard({
  id,
  prep,
  onDone,
}: {
  id: number;
  prep: Prep;
  onDone: () => void;
}): ReactElement {
  const api = useApi();
  const toast = useToast();
  const guard = useWriteGuard();
  const { refresh } = useOffline();
  const [present, setPresent] = useState<Record<number, number | null>>(
    Object.fromEntries(prep.lines.map((l) => [l.productId, l.presentQty])),
  );
  const [note, setNote] = useState('');
  const [result, setResult] = useState<RouteResponse<'createKitCheck'> | null>(null);
  const save = useMutation(() =>
    api.call('createKitCheck', {
      params: { id },
      body: {
        lines: prep.lines.map((l) => ({
          productId: l.productId,
          presentQty: present[l.productId] ?? 0,
        })),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
    }),
  );

  if (result) {
    return (
      <Card title="Contrôle enregistré">
        <Banner
          tone={result.result === 'CONFORME' ? 'success' : 'warning'}
          title={result.result === 'CONFORME' ? 'Trousse conforme' : 'Trousse non conforme'}
          live="polite"
        >
          <p>
            {result.result === 'CONFORME'
              ? 'Tout le contenu attendu est présent.'
              : 'Des éléments manquent : pensez à les commander.'}
          </p>
        </Banner>
        <ExportButtons report={`kit-check-${result.id}`} subject="le compte rendu de contrôle" />
      </Card>
    );
  }

  return (
    <Card title="Contrôler la trousse">
      {prep.lines.length === 0 ? (
        <p className="text-muted">
          Le contenu attendu n’est pas défini : un administrateur doit le renseigner.
        </p>
      ) : (
        <>
          <p className="text-muted">
            Comptez ce qui est réellement dans la trousse. Les quantités sont préremplies avec le
            stock enregistré.
          </p>
          {prep.lines.map((l) => (
            <section key={l.productId} className={common.lineCard} aria-label={l.productName}>
              <div className={common.lineHead}>
                <h3 className={common.lineTitle}>{l.productName}</h3>
                <span className="cluster">
                  <span>Attendu : {l.expectedQty}</span>
                  {l.hasExpired && <StatusBadge status="expired" />}
                  {l.nearestExpiry && !l.hasExpired && (
                    <span className="text-muted">péremption {formatDate(l.nearestExpiry)}</span>
                  )}
                </span>
              </div>
              <NumberField
                label={`Présent : ${l.productName}`}
                min={0}
                max={10_000}
                value={present[l.productId] ?? null}
                onChange={(v) => setPresent((p) => ({ ...p, [l.productId]: v }))}
              />
            </section>
          ))}
          <Field
            label="Remarque (facultatif)"
            maxLength={140}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <ErrorNote error={save.error} title="Contrôle non enregistré" />
          <Button
            icon="check"
            isLoading={save.isPending}
            disabled={guard.disabled}
            title={guard.reason}
            onClick={() =>
              void save.run().then((r) => {
                if (r) {
                  setResult(r);
                  toast.show({ title: 'Contrôle enregistré' });
                  onDone();
                  void refresh().catch(() => undefined);
                }
              })
            }
          >
            Enregistrer le contrôle
          </Button>
        </>
      )}
    </Card>
  );
}

function ContentCard({ id }: { id: number }): ReactElement {
  const api = useApi();
  const toast = useToast();
  const query = useApiQuery('getKitItems', { params: { id } });
  const [items, setItems] = useState<Array<{
    productId: number;
    productName: string;
    targetQty: number | null;
  }> | null>(null);
  useEffect(() => {
    if (query.data) setItems(query.data.map((i) => ({ ...i })));
  }, [query.data]);
  const save = useMutation(() =>
    api.call('putKitItems', {
      params: { id },
      body: {
        items: (items ?? []).map((i) => ({ productId: i.productId, targetQty: i.targetQty ?? 1 })),
      },
    }),
  );
  return (
    <Card title="Contenu attendu">
      <QueryView query={query}>
        {() => (
          <>
            {(items ?? []).length === 0 && (
              <p className="text-muted">Aucun produit attendu pour l’instant.</p>
            )}
            {(items ?? []).map((i) => (
              <section key={i.productId} className={common.lineCard} aria-label={i.productName}>
                <div className={common.lineHead}>
                  <h3 className={common.lineTitle}>{i.productName}</h3>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="close"
                    onClick={() =>
                      setItems((prev) => (prev ?? []).filter((x) => x.productId !== i.productId))
                    }
                    aria-label={`Retirer ${i.productName} du contenu`}
                  >
                    Retirer
                  </Button>
                </div>
                <NumberField
                  label={`Quantité attendue : ${i.productName}`}
                  min={1}
                  max={10_000}
                  value={i.targetQty}
                  onChange={(v) =>
                    setItems((prev) =>
                      (prev ?? []).map((x) =>
                        x.productId === i.productId ? { ...x, targetQty: v } : x,
                      ),
                    )
                  }
                />
              </section>
            ))}
            <h3>Ajouter un produit</h3>
            <ProductFinder
              scan={false}
              onPick={(p) =>
                setItems((prev) =>
                  (prev ?? []).some((x) => x.productId === p.id)
                    ? prev
                    : [...(prev ?? []), { productId: p.id, productName: p.name, targetQty: 1 }],
                )
              }
            />
            <ErrorNote error={save.error} title="Contenu non enregistré" />
            <Button
              icon="check"
              isLoading={save.isPending}
              onClick={() =>
                void save.run().then((r) => {
                  if (r) {
                    toast.show({ title: 'Contenu enregistré' });
                    query.reload();
                  }
                })
              }
            >
              Enregistrer le contenu
            </Button>
          </>
        )}
      </QueryView>
    </Card>
  );
}

/** Une trousse : contrôle du contenu, définition du contenu attendu (admin), historique. */
export function KitDetailPage(): ReactElement {
  const { id } = useParams();
  const kitId = Number(id);
  const isAdmin = useCurrentUser().user.role === 'admin';
  const locations = useApiQuery('listLocations', { query: { includeArchived: false } });
  const prep = useApiQuery('prepareKitCheck', { params: { id: kitId } });
  const history = useApiQuery('listKitChecks', { params: { id: kitId } });
  const name = locations.data?.find((l) => l.id === kitId)?.name ?? 'Trousse';
  usePageTitle(name);
  return (
    <>
      <PageHeader
        title={name}
        intro="Contrôle périodique, contenu attendu et historique des contrôles."
      />
      <QueryView query={prep}>
        {(p) => (
          <CheckCard key={p.lastCheckAt ?? 'none'} id={kitId} prep={p} onDone={history.reload} />
        )}
      </QueryView>
      {isAdmin && <ContentCard id={kitId} />}
      <Card title="Historique des contrôles">
        <QueryView query={history}>
          {(rows) => (
            <DataTable
              caption="Contrôles précédents"
              captionHidden
              rows={rows}
              getRowKey={(r) => r.id}
              columns={[
                {
                  key: 'checkedAt',
                  header: 'Date',
                  isRowHeader: true,
                  render: (r) => formatDateTime(r.checkedAt),
                },
                { key: 'user', header: 'Par', render: (r) => r.user.displayName },
                {
                  key: 'result',
                  header: 'Résultat',
                  render: (r) => (
                    <StatusBadge
                      status={r.result === 'CONFORME' ? 'ok' : 'warning'}
                      label={r.result === 'CONFORME' ? 'Conforme' : 'Non conforme'}
                    />
                  ),
                },
                { key: 'note', header: 'Remarque', render: (r) => r.note ?? '' },
              ]}
              rowActions={(r) => (
                <ExportButtons
                  report={`kit-check-${r.id}`}
                  subject={`le contrôle du ${formatDateTime(r.checkedAt)}`}
                />
              )}
              empty={<p className="text-muted">Aucun contrôle enregistré.</p>}
            />
          )}
        </QueryView>
      </Card>
    </>
  );
}
