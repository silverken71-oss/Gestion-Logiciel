import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { usePageTitle } from '../../app/page-title.js';
import { Button } from '../../design/components/Button.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { RadioGroup } from '../../design/components/Checkbox.js';
import {
  readThemePreference,
  setThemePreference,
  type ThemePreference,
} from '../../design/theme.js';
import { formatDateTime } from '../../i18n/format.js';
import { useCurrentUser, useSession } from '../../session/session-context.js';
import styles from './AccountPage.module.css';

const ROLE_LABELS = { admin: 'Administrateur', user: 'Utilisateur' } as const;

/** Mon compte : identité, mot de passe, préférences d'affichage (§7.2). */
export function AccountPage(): ReactElement {
  const me = useCurrentUser();
  const { logout } = useSession();
  const [theme, setTheme] = useState<ThemePreference>(readThemePreference);
  usePageTitle('Mon compte');
  const tz = me.publicSettings.timezone;
  return (
    <>
      <PageHeader title="Mon compte" />
      <Card title="Mes informations">
        <dl className={styles.facts}>
          <dt>Nom affiché</dt>
          <dd>{me.user.displayName}</dd>
          <dt>Identifiant</dt>
          <dd className="mono">{me.user.username}</dd>
          <dt>Rôle</dt>
          <dd>{ROLE_LABELS[me.user.role]}</dd>
          <dt>Dernière connexion</dt>
          <dd>
            {me.user.lastLoginAt ? formatDateTime(me.user.lastLoginAt, tz) : 'Première connexion'}
          </dd>
        </dl>
        <p className="text-muted">
          Pour modifier votre nom ou votre rôle, adressez-vous à un administrateur du cabinet.
        </p>
      </Card>
      <Card title="Sécurité">
        <p>Changez votre mot de passe si vous pensez qu’une autre personne le connaît.</p>
        <div className="cluster">
          <Link to="/mot-de-passe" className={styles.buttonLink}>
            Changer de mot de passe
          </Link>
          <Button variant="secondary" icon="logout" onClick={() => void logout()}>
            Se déconnecter
          </Button>
        </div>
      </Card>
      <Card title="Affichage">
        <RadioGroup<ThemePreference>
          legend="Thème de couleurs"
          name="theme"
          value={theme}
          onChange={(value) => {
            setTheme(value);
            setThemePreference(value);
          }}
          options={[
            {
              value: 'system',
              label: 'Comme l’ordinateur',
              hint: 'Suit le réglage clair ou sombre du système.',
            },
            { value: 'light', label: 'Clair' },
            { value: 'dark', label: 'Sombre', hint: 'Fond sombre, moins éblouissant le soir.' },
          ]}
        />
        <p className="text-muted">
          Ce choix est mémorisé sur cet appareil uniquement. Pour agrandir le texte, utilisez le
          zoom du navigateur (Ctrl et +, ou ⌘ et + sur Mac).
        </p>
      </Card>
    </>
  );
}
