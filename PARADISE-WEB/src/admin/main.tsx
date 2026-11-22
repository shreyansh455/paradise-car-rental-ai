import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './admin.css';
import '../shared/fx.css';
import { initMotion } from '../shared/motion';

// Card spotlight on every panel and stat tile; page lists rise in; off-screen animations pause.
initMotion('.fx-card');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
