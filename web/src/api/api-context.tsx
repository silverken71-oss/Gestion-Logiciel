import { createContext, useContext, type ReactElement, type ReactNode } from 'react';
import { api, type ApiClient } from './client.js';

const ApiContext = createContext<ApiClient>(api);

/** Fournit un client d'API (tests : faux serveur) ; par défaut, le client unique `api`. */
export function ApiProvider({
  client,
  children,
}: {
  client: ApiClient;
  children: ReactNode;
}): ReactElement {
  return <ApiContext.Provider value={client}>{children}</ApiContext.Provider>;
}

/** Client d'API courant (à préférer à l'import direct de `api` dans les composants). */
export function useApi(): ApiClient {
  return useContext(ApiContext);
}
