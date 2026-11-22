import path from 'path';
import { defineConfig } from 'vite';

// Security headers for the dev and preview servers (production: the same set, plus HSTS and a CSP, at the web host;
// see PROJECT-DOCUMENTATION/guides/web-security-headers.md). Nothing here is ever framed by another site.
const SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self), payment=()',
};
import react from '@vitejs/plugin-react';

// No secrets are ever passed to the browser bundle (no `define` of API keys): AI runs through the Paradise API.
export default defineConfig(() => {
    return {
      server: {
        port: 3000,
        // The LAN, on purpose (phones on the same Wi-Fi). Only static files are served; /@fs is denied by Vite.
        host: '0.0.0.0',
        headers: SECURITY_HEADERS,
      },
      preview: {
        headers: SECURITY_HEADERS,
      },
      plugins: [react()],
      // Workers as ES modules (MapLibre's map worker is loaded as a module worker).
      worker: { format: 'es' as const },
      build: {
        rollupOptions: {
          input: { main: path.resolve(__dirname, 'index.html'), admin: path.resolve(__dirname, 'admin/index.html') },
          // Pages are loaded on demand (React.lazy). Libraries go in a few long-lived chunks instead of dozens of
          // one-icon files: React, the border beam, and the icons.
          output: {
            manualChunks(id) {
              if (!id.includes('node_modules')) return undefined;
              if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
              if (id.includes('node_modules/lucide-react')) return 'icons';
              if (id.includes('node_modules/border-beam')) return 'beam';
              return undefined;
            },
          },
        },
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
