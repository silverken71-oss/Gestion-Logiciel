// Configuration ESLint (flat config) : TypeScript typé + règles de sécurité (§5.6, §8).
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import local from './eslint-rules/index.js';

/** Constructions interdites partout : XSS, exécution de code dynamique. */
const securitySyntax = [
  {
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message: 'dangerouslySetInnerHTML interdit (XSS, §5.6).',
  },
  {
    selector: 'AssignmentExpression[left.property.name=/^(innerHTML|outerHTML)$/]',
    message: 'innerHTML/outerHTML interdits (XSS, §5.6).',
  },
  {
    selector: "CallExpression[callee.property.name='insertAdjacentHTML']",
    message: 'insertAdjacentHTML interdit (XSS, §5.6).',
  },
  {
    selector: "MemberExpression[object.name='document'][property.name=/^(write|writeln)$/]",
    message: 'document.write interdit.',
  },
];

export default tseslint.config(
  {
    ignores: [
      '.claude/**',
      'packaging/sea/build/**',
      'packaging/sea/dist/**',
      'web/scripts/**',
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      'e2e/test-results/**',
      'e2e/playwright-report/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    plugins: { local },
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'off',
      '@typescript-eslint/no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-script-url': 'error',
      'no-restricted-syntax': ['error', ...securitySyntax],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'local/no-sql-concat': 'error',
      'local/no-async-in-tx': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    // shared/ : code pur, sans E/S, utilisable client et serveur.
    files: ['shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['node:*', 'fs', 'path', 'crypto', 'os', 'child_process'],
              message: 'shared/ doit rester pur (aucune E/S).',
            },
          ],
        },
      ],
    },
  },
  {
    // web/ : aucun module Node ; jamais de stockage du jeton CSRF ou de session côté JS persistant.
    files: ['web/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['node:*'], message: 'Module Node interdit dans le navigateur.' }] },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'localStorage', message: 'Pas de donnée sensible dans localStorage (§5.13).' },
      ],
    },
  },
  {
    // server/ : seul db/connection.ts importe node:sqlite ; pas de processus externe hors module distant.
    files: ['server/src/**/*.ts'],
    ignores: ['server/src/db/connection.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'node:sqlite', message: 'Accès SQLite uniquement via db/connection.ts.' },
            {
              name: 'node:child_process',
              message: 'Processus externe interdit (exception : module remote, ADR).',
            },
          ],
        },
      ],
    },
  },
  {
    // web/ : aucun attribut `style` (CSP `style-src 'self'`, §5.7) ; classes CSS uniquement.
    files: ['web/src/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...securitySyntax,
        {
          selector: "JSXAttribute[name.name='style']",
          message: 'Style en ligne interdit (CSP §5.7) : utilisez une classe CSS.',
        },
      ],
    },
  },
  {
    // Tests web (Vitest, Node) : lecture des fichiers livrés (jetons CSS) autorisée.
    files: ['web/src/**/*.test.{ts,tsx}'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // Tests : assertions dynamiques et accès bas niveau tolérés.
    files: ['**/*.test.ts', '**/*.test.tsx', 'server/test/**/*.ts', 'e2e/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  {
    // Configuration de build (Node) : le plugin du service worker lit le disque et calcule une empreinte.
    files: ['web/vite.config.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // Scripts de build et d'empaquetage (Node, hors projet TypeScript) : sortie console légitime.
    files: ['packaging/**/*.mjs', 'scripts/**/*.mjs', 'desktop/scripts/**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      ...tseslint.configs.disableTypeChecked.languageOptions,
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        URL: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
      },
    },
    rules: { ...tseslint.configs.disableTypeChecked.rules, 'no-console': 'off' },
  },
);
