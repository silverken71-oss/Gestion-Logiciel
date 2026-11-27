import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './design/fonts.css';
import './design/tokens.css';
import './design/base.css';
import { App } from './app.js';
import { applyTheme, watchSystemTheme } from './design/theme.js';

applyTheme();
watchSystemTheme();

const root = document.getElementById('root');
if (!root) throw new Error('Élément #root absent');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
