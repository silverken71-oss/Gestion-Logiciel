import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// SPA servie par le serveur (même origine) : aucune ressource externe, aucun script en ligne (CSP §5.7).
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: false,
    // Les modules sont émis en fichiers séparés (pas de script en ligne).
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
  server: {
    // En développement, l'API tourne sur le serveur local (WP8 ajoutera le proxy).
    strictPort: true,
  },
});
