import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '../../design/components/Card.js';
import { EmptyState } from '../../design/components/EmptyState.js';
import { usePageTitle } from '../page-title.js';

export function NotFoundPage(): ReactElement {
  usePageTitle('Page introuvable');
  return (
    <>
      <PageHeader title="Page introuvable" />
      <EmptyState
        icon="search"
        title="Cette adresse ne correspond à aucun écran"
        description="Le lien est peut-être ancien ou mal recopié."
        action={<Link to="/">Retour à l’accueil</Link>}
      />
    </>
  );
}
