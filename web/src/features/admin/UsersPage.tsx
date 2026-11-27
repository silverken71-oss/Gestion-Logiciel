import { useState, type ReactElement } from 'react';
import type { RouteResponse } from '@gestion-stock/shared';
import { useApi } from '../../api/api-context.js';
import { useApiQuery, useMutation } from '../../api/use-query.js';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { PageHeader } from '../../design/components/Card.js';
import { Checkbox } from '../../design/components/Checkbox.js';
import { ConfirmDialog } from '../../design/components/ConfirmDialog.js';
import { DataTable } from '../../design/components/DataTable.js';
import { Dialog } from '../../design/components/Dialog.js';
import { Field } from '../../design/components/Field.js';
import { Select } from '../../design/components/Select.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { useToast } from '../../design/components/Toast.js';
import { formatDateTime } from '../../i18n/format.js';
import { useCurrentUser } from '../../session/session-context.js';
import { saveBlob } from '../common/helpers.js';
import { ErrorNote, QueryView } from '../common/QueryView.js';
import { useWriteGuard } from '../../offline/OfflineProvider.js';

type User = RouteResponse<'listUsers'>[number];
type Role = User['role'];
type Mode =
  | { kind: 'create' }
  | { kind: 'edit'; user: User }
  | { kind: 'reset'; user: User }
  | { kind: 'anonymize'; user: User }
  | null;

const ROLE_OPTIONS = [
  { value: 'user', label: 'Utilisateur' },
  { value: 'admin', label: 'Administrateur' },
];

/** Administration des comptes : création, modification, mot de passe provisoire, déblocage, RGPD. */
export function UsersPage(): ReactElement {
  const guard = useWriteGuard();
  usePageTitle('Utilisateurs');
  const api = useApi();
  const toast = useToast();
  const me = useCurrentUser();
  const query = useApiQuery('listUsers');
  const [mode, setMode] = useState<Mode>(null);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<Role>('user');
  const [active, setActive] = useState(true);
  const [password, setPassword] = useState('');

  const close = (): void => {
    setMode(null);
    setPassword('');
  };
  const done = (title: string): void => {
    close();
    toast.show({ title });
    query.reload();
  };

  const create = useMutation(() =>
    api.call('createUser', {
      body: {
        username: username.trim(),
        displayName: displayName.trim(),
        role,
        temporaryPassword: password,
      },
    }),
  );
  const update = useMutation(() =>
    api.call('updateUser', {
      params: { id: mode?.kind === 'edit' ? mode.user.id : 0 },
      body: { displayName: displayName.trim(), role, isActive: active },
    }),
  );
  const reset = useMutation(async () => {
    await api.call('resetUserPassword', {
      params: { id: mode?.kind === 'reset' ? mode.user.id : 0 },
      body: { temporaryPassword: password },
    });
    return true;
  });
  const unlock = useMutation(async (id: number) => {
    await api.call('unlockUser', { params: { id } });
    return true;
  });
  const anonymize = useMutation(async () => {
    await api.call('anonymizeUser', {
      params: { id: mode?.kind === 'anonymize' ? mode.user.id : 0 },
      body: { confirm: true },
    });
    return true;
  });
  const exportUser = useMutation(async (u: User) => {
    const data = await api.call('exportUser', { params: { id: u.id } });
    saveBlob(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      `donnees-${u.username}.json`,
    );
    return true;
  });

  const open = (m: NonNullable<Mode>): void => {
    create.reset();
    update.reset();
    reset.reset();
    anonymize.reset();
    if (m.kind === 'edit') {
      setDisplayName(m.user.displayName);
      setRole(m.user.role);
      setActive(m.user.isActive);
    } else if (m.kind === 'create') {
      setUsername('');
      setDisplayName('');
      setRole('user');
    }
    setPassword('');
    setMode(m);
  };

  const passwordField = (
    <Field
      label="Mot de passe provisoire"
      type="password"
      revealable
      required
      hint="12 caractères minimum. La personne devra le changer à sa première connexion."
      value={password}
      autoComplete="new-password"
      onChange={(e) => setPassword(e.target.value)}
    />
  );

  return (
    <>
      <PageHeader
        title="Utilisateurs"
        intro="Les comptes qui peuvent se connecter au logiciel."
        actions={
          <Button
            disabled={guard.disabled}
            title={guard.reason}
            icon="plus"
            onClick={() => open({ kind: 'create' })}
          >
            Nouvel utilisateur
          </Button>
        }
      />
      <ErrorNote error={unlock.error ?? exportUser.error} />
      <QueryView query={query}>
        {(users) => (
          <DataTable
            caption="Comptes utilisateurs"
            rows={users}
            getRowKey={(u) => u.id}
            columns={[
              {
                key: 'displayName',
                header: 'Nom',
                isRowHeader: true,
                render: (u) => u.displayName,
              },
              {
                key: 'username',
                header: 'Identifiant',
                render: (u) => <span className="mono">{u.username}</span>,
              },
              {
                key: 'role',
                header: 'Rôle',
                render: (u) => (u.role === 'admin' ? 'Administrateur' : 'Utilisateur'),
              },
              {
                key: 'state',
                header: 'État',
                render: (u) =>
                  u.isAnonymized ? (
                    <StatusBadge status="neutral" label="Anonymisé" />
                  ) : !u.isActive ? (
                    <StatusBadge status="neutral" label="Désactivé" />
                  ) : u.lockedUntil && new Date(u.lockedUntil) > new Date() ? (
                    <StatusBadge status="warning" label="Verrouillé" />
                  ) : (
                    <StatusBadge status="ok" label="Actif" />
                  ),
              },
              {
                key: 'lastLoginAt',
                header: 'Dernière connexion',
                render: (u) => (u.lastLoginAt ? formatDateTime(u.lastLoginAt) : 'Jamais'),
              },
            ]}
            rowActions={(u) =>
              u.isAnonymized ? null : (
                <span className="cluster">
                  <Button
                    disabled={guard.disabled}
                    title={guard.reason}
                    variant="secondary"
                    size="sm"
                    onClick={() => open({ kind: 'edit', user: u })}
                  >
                    {`Modifier ${u.displayName}`}
                  </Button>
                  <Button
                    disabled={guard.disabled}
                    title={guard.reason}
                    variant="secondary"
                    size="sm"
                    icon="key"
                    onClick={() => open({ kind: 'reset', user: u })}
                  >
                    {`Mot de passe de ${u.displayName}`}
                  </Button>
                  {u.lockedUntil && new Date(u.lockedUntil) > new Date() && (
                    <Button
                      disabled={guard.disabled}
                      title={guard.reason}
                      variant="secondary"
                      size="sm"
                      icon="lock"
                      onClick={() =>
                        void unlock.run(u.id).then((ok) => ok && done('Compte déverrouillé'))
                      }
                    >
                      {`Déverrouiller ${u.displayName}`}
                    </Button>
                  )}
                  <Button
                    disabled={guard.disabled}
                    title={guard.reason}
                    variant="ghost"
                    size="sm"
                    icon="download"
                    onClick={() => void exportUser.run(u)}
                  >
                    {`Exporter les données de ${u.displayName}`}
                  </Button>
                  {u.id !== me.user.id && (
                    <Button
                      disabled={guard.disabled}
                      title={guard.reason}
                      variant="ghost"
                      size="sm"
                      onClick={() => open({ kind: 'anonymize', user: u })}
                    >
                      {`Anonymiser ${u.displayName}`}
                    </Button>
                  )}
                </span>
              )
            }
          />
        )}
      </QueryView>

      <Dialog
        open={mode?.kind === 'create'}
        onClose={close}
        title="Nouvel utilisateur"
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              Annuler
            </Button>
            <Button
              disabled={guard.disabled}
              title={guard.reason}
              isLoading={create.isPending}
              onClick={() => void create.run().then((r) => r && done('Utilisateur créé'))}
            >
              Créer le compte
            </Button>
          </>
        }
      >
        <ErrorNote error={create.error} />
        <Field
          label="Identifiant de connexion"
          required
          value={username}
          autoComplete="off"
          error={create.error?.fieldError('username')}
          onChange={(e) => setUsername(e.target.value)}
        />
        <Field
          label="Nom affiché"
          required
          value={displayName}
          error={create.error?.fieldError('displayName')}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <Select
          label="Rôle"
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
          options={ROLE_OPTIONS}
        />
        {passwordField}
      </Dialog>

      <Dialog
        open={mode?.kind === 'edit'}
        onClose={close}
        title="Modifier le compte"
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              Annuler
            </Button>
            <Button
              disabled={guard.disabled}
              title={guard.reason}
              isLoading={update.isPending}
              onClick={() => void update.run().then((r) => r && done('Compte modifié'))}
            >
              Enregistrer
            </Button>
          </>
        }
      >
        <ErrorNote error={update.error} />
        <Field
          label="Nom affiché"
          required
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <Select
          label="Rôle"
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
          options={ROLE_OPTIONS}
        />
        <Checkbox
          label="Compte actif (peut se connecter)"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
      </Dialog>

      <Dialog
        open={mode?.kind === 'reset'}
        onClose={close}
        title="Nouveau mot de passe provisoire"
        description={
          mode?.kind === 'reset'
            ? `Pour ${mode.user.displayName}. Communiquez-le de vive voix.`
            : undefined
        }
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              Annuler
            </Button>
            <Button
              disabled={guard.disabled}
              title={guard.reason}
              isLoading={reset.isPending}
              onClick={() => void reset.run().then((r) => r && done('Mot de passe réinitialisé'))}
            >
              Réinitialiser
            </Button>
          </>
        }
      >
        <ErrorNote error={reset.error} />
        {passwordField}
      </Dialog>

      <ConfirmDialog
        open={mode?.kind === 'anonymize'}
        title="Anonymiser ce compte ?"
        message={
          <>
            <Banner tone="danger" title="Action irréversible">
              <p>
                Le nom et l’identifiant seront effacés ; les mouvements passés restent dans
                l’historique sous un nom anonyme.
              </p>
            </Banner>
          </>
        }
        confirmLabel="Anonymiser définitivement"
        tone="danger"
        error={anonymize.error?.message}
        onCancel={close}
        onConfirm={async () => {
          if (await anonymize.run()) done('Compte anonymisé');
        }}
      />
    </>
  );
}
