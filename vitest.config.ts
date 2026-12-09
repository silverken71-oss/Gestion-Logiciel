import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'shared/src/**/*.test.ts',
      'server/src/**/*.test.ts',
      'server/test/**/*.test.ts',
      'web/src/**/*.test.{ts,tsx}',
      'desktop/test/**/*.test.ts',
      'eslint-rules/**/*.test.js',
    ],
    environment: 'node',
    // Tests de base : fichiers SQLite temporaires isolés par test ; pas de partage d'état.
    pool: 'forks',
    restoreMocks: true,
  },
});
