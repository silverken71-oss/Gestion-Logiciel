import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// SPA servie par le serveur (même origine) : aucune ressource externe, aucun script ni style en
// ligne (CSP §5.7). Polices et icônes sont des fichiers du paquet.
export default defineConfig({
  plugins: [react()],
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
