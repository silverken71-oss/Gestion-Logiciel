import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import pkg from './package.json' with { type: 'json' };
import { isShellFile } from './src/offline/sw-routing.js';

const SW_SOURCE = fileURLToPath(new URL('./src/offline/sw.ts', import.meta.url));
const PUBLIC_ICONS = fileURLToPath(new URL('./public/icons', import.meta.url));

/**
 * Service worker écrit à la main (§7.1) : `sw.ts` est émis en `/sw.js` (sans empreinte, servi
 * `no-cache`) avec la liste de pré-cache (fichiers du build hors WASM) et un identifiant de
 * version dérivé de leur contenu, injectés à la place de `__PRECACHE__` / `__BUILD_ID__`.
 */
function serviceWorkerPlugin(): Plugin {
  return {
    name: 'gs-service-worker',
    apply: 'build',
    buildStart() {
      this.emitFile({ type: 'chunk', id: SW_SOURCE, fileName: 'sw.js' });
    },
    generateBundle(_options, bundle) {
      const sw = bundle['sw.js'];
      if (sw?.type !== 'chunk') throw new Error('sw.js absent du build');
      const files = Object.keys(bundle).map((f) => `/${f}`);
      const extra = [
        '/manifest.webmanifest',
        ...readdirSync(PUBLIC_ICONS).map((f) => `/icons/${f}`),
      ];
      const precache = ['/', ...files, ...extra].filter(isShellFile).sort();
      const id = createHash('sha256')
        .update(precache.join('\n'))
        .update(
          Object.values(bundle)
            .map((b) => (b.type === 'chunk' ? b.code : b.fileName))
            .join(''),
        )
        .digest('hex')
        .slice(0, 12);
      sw.code = sw.code
        .replaceAll('__PRECACHE__', JSON.stringify(precache))
        .replaceAll('__BUILD_ID__', JSON.stringify(id));
    },
  };
}

// SPA servie par le serveur (même origine) : aucune ressource externe, aucun script ni style en
// ligne (CSP §5.7). Polices et icônes sont des fichiers du paquet.
export default defineConfig({
  plugins: [react(), serviceWorkerPlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    // Les modules sont émis en fichiers séparés (pas de script en ligne).
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        // React et le routeur dans un fichier stable (cache navigateur entre versions).
        manualChunks: (id) =>
          /node_modules\/(react|react-dom|react-router|scheduler)\//.test(id)
            ? 'vendor'
            : undefined,
      },
    },
  },
  server: {
    strictPort: true,
    // Développement : l'API tourne sur le serveur local (HTTPS 8443 par défaut).
    proxy: {
      '/api': {
        target: process.env.GS_API_URL ?? 'https://localhost:8443',
        // CA locale auto-signée en développement uniquement.
        secure: false,
      },
    },
  },
});
