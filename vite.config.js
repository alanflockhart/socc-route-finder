import { defineConfig } from 'vite';
import { resolve, basename } from 'path';
import { mkdir, writeFile } from 'fs/promises';

function soccSubmitMiddlewarePlugin() {
  return {
    name: 'socc-submit-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (
          req.method !== 'POST' ||
          (!req.url?.startsWith('/socc-route-finder/__socc/submit-route') &&
            !req.url?.startsWith('/__socc/submit-route'))
        ) {
          return next();
        }

        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');

          const safeFilename = basename(String(body.filename || 'route.gpx')).replace(
            /[^A-Za-z0-9_.()-]/g,
            ''
          );
          const safeSlug = String(body.slug || 'route')
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, '-');

          const gpxOut = resolve(__dirname, 'public/gpx', safeFilename);
          const subDir = resolve(__dirname, 'submissions');
          const subOut = resolve(subDir, `${safeSlug}.json`);

          await mkdir(subDir, { recursive: true });
          if (body.gpxContent) {
            await writeFile(gpxOut, String(body.gpxContent), 'utf8');
          }
          await writeFile(
            subOut,
            JSON.stringify(
              { route: body.route, sheetRow: body.sheetRow, savedAt: new Date().toISOString() },
              null,
              2
            ),
            'utf8'
          );

          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              ok: true,
              mode: 'local-dev',
              prUrl: `https://github.com/alanflockhart/socc-route-finder/compare/master...route/${safeSlug}?expand=1`,
              branch: `route/${safeSlug}`,
              files: [`public/gpx/${safeFilename}`, `submissions/${safeSlug}.json`],
            })
          );
        } catch (err) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
    },
  };
}

export default defineConfig({
  // Base path for GitHub Pages deployment
  base: '/socc-route-finder/',
  plugins: [soccSubmitMiddlewarePlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        'route-analyser': resolve(__dirname, 'route-analyser.html'),
        'submit-route': resolve(__dirname, 'submit-route.html'),
      },
    },
  },
  server: {
    port: 3000,
    open: true,
  },
  test: {
    exclude: ['e2e/**', 'node_modules/**'],
  },
});
