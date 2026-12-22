import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createApiMiddleware } from './workers/api/src/vite-plugin.js';

const repoRoot = path.dirname(fileURLToPath(import.meta.url));

function menviloApi() {
  let middleware = null;
  const attach = (server) => {
    if (!middleware) middleware = createApiMiddleware({});
    server.middlewares.use((req, res, next) => middleware(req, res, next));
  };
  return {
    name: 'menvilo-api',
    configureServer(server) { attach(server); },
    configurePreviewServer(server) { attach(server); }
  };
}

export default defineConfig({
  plugins: [react(), menviloApi()],
  server: { host: true, allowedHosts: true, port: 3000 },
  preview: { host: true, allowedHosts: true, port: 3000 },
  build: { outDir: 'dist', sourcemap: false },
  resolve: { alias: { 'node:sqlite': path.join(repoRoot, 'tests/sqlite-shim.js') } },
  test: {
    server: { deps: { external: ['node:sqlite'] } },
    testTimeout: 20000,
    hookTimeout: 20000
  }
});
