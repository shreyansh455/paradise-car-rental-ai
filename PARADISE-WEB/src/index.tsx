import './tailwind.css';
import './shared/fx.css';

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { initMotion } from './shared/motion';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

// No service worker: the old one served `/` and `/index.html` cache-first forever, so security fixes (headers, removed
// scripts) would never reach returning visitors. Remove any copy a browser still has, and its caches.
if ('serviceWorker' in navigator) {
  void navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => void r.unregister()));
  if ('caches' in window) void caches.keys().then((keys) => keys.forEach((k) => void caches.delete(k)));
}

// Card spotlight, scroll reveals and off-screen animation pausing (one observer, one pointer listener).
initMotion('.fx-card');

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
