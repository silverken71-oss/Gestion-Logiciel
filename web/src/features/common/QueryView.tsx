import type { ReactElement, ReactNode } from 'react';
import type { ApiError } from '../../api/errors.js';
import type { QueryState } from '../../api/use-query.js';
import { Banner } from '../../design/components/Banner.js';
import { Button } from '../../design/components/Button.js';
import { LoadingState } from '../../design/components/LoadingState.js';

/** Erreur d'une action d'écriture, annoncée aux lecteurs d'écran. */
export function ErrorNote({
  error,
  title = 'L’action n’a pas abouti',
}: {
  error: ApiError | null;
  title?: string;
}): ReactElement | null {
  if (!error) return null;
  return (
    <Banner tone="danger" title={title} live="assertive">
      <p>{error.message}</p>
    </Banner>
  );
}

/** Erreur de chargement avec bouton « Réessayer ». */
export function LoadError({
  error,
  onRetry,
}: {
  error: ApiError;
  onRetry: () => void;
}): ReactElement {
  return (
    <Banner
      tone="danger"
      title="Chargement impossible"
      live="assertive"
      actions={
        <Button variant="secondary" icon="history" onClick={onRetry}>
          Réessayer
        </Button>
      }
    >
      <p>{error.message}</p>
    </Banner>
  );
}

/**
 * Affiche chargement, erreur (avec « Réessayer ») ou contenu. Les données déjà reçues restent
 * affichées pendant un rechargement.
 */
export function QueryView<T>({
  query,
  loadingLabel,
  children,
}: {
  query: QueryState<T>;
  loadingLabel?: string;
  children: (data: T) => ReactNode;
}): ReactElement {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error) return <LoadError error={query.error} onRetry={query.reload} />;
  return <LoadingState label={loadingLabel} />;
}
