import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Prevent Vite SPA fallback from returning index.html for missing JSON data
 * or unhosted /.netlify/functions/* endpoints during plain `vite dev`.
 */
function jsonFallbackGuardPlugin(): Plugin {
  return {
    name: 'fdf-json-fallback-guard',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = (req.url ?? '').split('?')[0];

        if (urlPath.startsWith('/.netlify/functions/')) {
          res.statusCode = 501;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              error:
                'Netlify Functions are not served by plain `npm run dev`. Run `netlify dev` (or deploy to Netlify) to invoke /.netlify/functions/*.',
            }),
          );
          return;
        }

        if (urlPath === '/heroines.json') {
          const dataFile = path.resolve(process.cwd(), 'public', 'heroines.json');
          if (!fs.existsSync(dataFile)) {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                error:
                  'public/heroines.json does not exist yet. Generate a verified heroine shortlist first (see reports/heroine-shortlist.md).',
              }),
            );
            return;
          }
        }

        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), jsonFallbackGuardPlugin()],
  server: {
    port: 5173,
    host: true,
  },
});
