import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Gera o service worker (dist/sw.js) depois do build, com a lista de arquivos
 * para funcionar offline. Sem dependências extras.
 */
function serviceWorkerPlugin(): Plugin {
  return {
    name: 'mck-service-worker',
    apply: 'build',
    closeBundle() {
      const dist = path.resolve(__dirname, 'dist');
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const f of fs.readdirSync(dir)) {
          const full = path.join(dir, f);
          if (fs.statSync(full).isDirectory()) walk(full);
          else if (!f.endsWith('.map') && f !== 'sw.js') files.push(path.relative(dist, full).split(path.sep).join('/'));
        }
      };
      walk(dist);
      const version = Date.now().toString(36);
      const template = fs.readFileSync(path.resolve(__dirname, 'src/sw-template.js'), 'utf8');
      const sw = template
        .replace('__VERSION__', version)
        .replace('__PRECACHE__', JSON.stringify(['./', ...files.map((f) => './' + f)]));
      fs.writeFileSync(path.join(dist, 'sw.js'), sw);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), serviceWorkerPlugin()],
  build: {
    chunkSizeWarningLimit: 1500,
  },
  // Em dev, a API roda em http://localhost:3000 (npm run dev:api).
  server: { proxy: { '/api': 'http://localhost:3000', '/healthz': 'http://localhost:3000' } },
  test: {
    environment: 'node',
  },
} as any);
