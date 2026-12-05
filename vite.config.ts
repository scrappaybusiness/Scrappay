import fs from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

function resolveBasePath(): string {
  const repoName = process.env.GITHUB_REPOSITORY?.split('/')[1];
  const rawBase =
    process.env.VITE_BASE_PATH ||
    (process.env.GITHUB_ACTIONS === 'true' && repoName ? `/${repoName}/` : '/');
  const trimmed = String(rawBase || '/').trim() || '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export default defineConfig(() => {
  const base = resolveBasePath();

  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'scrappay-spa-404',
        writeBundle(options) {
          const outDir = options.dir ? path.resolve(options.dir) : path.resolve(__dirname, 'dist');
          const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Scrap Pay - Redirecting...</title>
    <script>
      (function () {
        var l = window.location;
        var basePath = ${JSON.stringify(base)};
        try {
          sessionStorage.setItem('scrappay_spa_redirect', l.pathname + l.search + l.hash);
        } catch (e) {}
        l.replace(l.origin + basePath + l.search + l.hash);
      })();
    </script>
  </head>
  <body></body>
</html>
`;
          fs.writeFileSync(path.join(outDir, '404.html'), html, 'utf8');
        }
      }
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
