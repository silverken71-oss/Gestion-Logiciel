import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Banner } from '../design/components/Banner.js';
import { Button } from '../design/components/Button.js';

interface State {
  failed: boolean;
}

/** Dernier filet : une erreur de rendu affiche un message clair au lieu d'une page blanche. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert">
        <Banner tone="danger" title="Une erreur inattendue est survenue">
          <p>Rechargez la page. Si le problème persiste, prévenez l’administrateur du cabinet.</p>
          <Button icon="history" onClick={() => window.location.reload()}>
            Recharger la page
          </Button>
        </Banner>
      </div>
    );
  }
}
