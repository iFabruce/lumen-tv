import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
// @ts-ignore - plain ESM module shared with the production server
import { handleProxy } from './server/proxy.mjs';
// @ts-ignore
import { handleAccounts } from './server/accounts.mjs';

// Mounts the stream/API proxy on /proxy in dev and preview, like the production server.
const xtreamProxy = (): Plugin => ({
  name: 'xtream-proxy',
  configureServer(server) {
    server.middlewares.use('/proxy', (req, res) => handleProxy(req, res));
    server.middlewares.use('/api/accounts', (req, res) => handleAccounts(req, res));
  },
  configurePreviewServer(server) {
    server.middlewares.use('/proxy', (req, res) => handleProxy(req, res));
    server.middlewares.use('/api/accounts', (req, res) => handleAccounts(req, res));
  },
});

export default defineConfig({
  plugins: [react(), xtreamProxy()],
  server: { host: '127.0.0.1', port: 5173 },
  preview: { host: '127.0.0.1', port: 5174 },
  // chrome87: older Android TV WebViews.
  build: { chunkSizeWarningLimit: 700, target: ['chrome87', 'safari14', 'firefox90'] },
});
