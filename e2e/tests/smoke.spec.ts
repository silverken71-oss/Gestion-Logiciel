import { expect, test } from '@playwright/test';

// Parcours réels livrés par WP11 ; test désactivé tant que le serveur n'est pas lançable (WP1/WP10).
test.skip('le serveur répond sur /api/v1/health', async ({ request }) => {
  const res = await request.get('/api/v1/health');
  expect(res.status()).toBe(200);
});
