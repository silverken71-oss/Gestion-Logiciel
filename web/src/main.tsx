import './zod-config.js';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './design/fonts.css';
import './design/tokens.css';
import './design/base.css';
import { App } from './app.js';
import { registerServiceWorker } from './offline/register-sw.js';
import { applyTheme, watchSystemTheme } from './design/theme.js';

applyTheme();
watchSystemTheme();
registerServiceWorker();

const root = document.getElementById('root');
if (!root) throw new Error('Élément #root absent');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
