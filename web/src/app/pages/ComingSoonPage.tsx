import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '../../design/components/Card.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { usePageTitle } from '../page-title.js';

/** Écran réservé à un lot ultérieur (WP9 et suivants) : la navigation reste complète. */
export function ComingSoonPage({ title }: { title: string }): ReactElement {
  usePageTitle(title);
  return (
    <>
      <PageHeader title={title} />
      <EmptyState
        icon="clock"
        title="Écran en préparation"
        description="Cet écran sera disponible dans une prochaine version du logiciel."
        action={<Link to="/">Retour à l’accueil</Link>}
      />
    </>
  );
}
