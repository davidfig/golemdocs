import { createReadStream, existsSync, readdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { welcomeContent } from './seo';

const CORPUS_DIR = path.resolve(import.meta.dirname, '../.cache/docx-corpus');
const CORPUS_URL = '/__corpus/';

/**
 * The round-trip test corpus (pnpm --filter @golemdocs/docx corpus), served by the dev server only:
 * GET /__corpus/ lists the files, /__corpus/<name> serves one. Builds never reference it.
 */
function docxCorpus(): Plugin {
  return {
    name: 'docx-corpus',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(CORPUS_URL, (req, res) => {
        let name: string;
        try {
          name = decodeURIComponent((req.url ?? '/').split('?')[0].slice(1));
        } catch {
          res.statusCode = 400; // a malformed escape would otherwise throw out of the middleware
          res.end();
          return;
        }
        if (!name) {
          const files = existsSync(CORPUS_DIR) ? readdirSync(CORPUS_DIR).filter((f) => /\.docx$/i.test(f)) : [];
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(files.sort((a, b) => a.localeCompare(b))));
          return;
        }
        const file = path.join(CORPUS_DIR, path.basename(name));
        if (!existsSync(file)) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        createReadStream(file).pipe(res);
      });
    },
  };
}

/**
 * The viewer page's address is /view?s=… or /view?p=… (src/viewer/share.ts): the site serves view/index.html there, as Cloudflare
 * serves a folder's index.html at its name without the slash (and redirects /view/ to it). The dev server only knows /view/, so
 * this hands it that.
 */
function viewerAddress(): Plugin {
  return {
    name: 'viewer-address',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url === '/view' || req.url?.startsWith('/view?')) req.url = `/view/${req.url.slice('/view'.length)}`;
        next();
      });
    },
  };
}

/**
 * Names each production build: `__BUILD_ID__` in the code, and `build.json` (`{ "id": ... }`) in the output.
 * An open page asks for the file now and then, and offers a reload when the id has changed (src/buildCheck.ts).
 */
function buildId(): Plugin {
  const id = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  return {
    name: 'build-id',
    config: (_, { command }) => ({ define: { __BUILD_ID__: JSON.stringify(command === 'build' ? id : '') } }),
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'build.json', source: JSON.stringify({ id }) });
    },
  };
}

// The end-to-end tests run their own client and server on other ports (see playwright.config.ts).
const CLIENT_PORT = Number(process.env.WORD_CLIENT_PORT ?? 5173);
const API_PORT = Number(process.env.WORD_API_PORT ?? 3001);

export default defineConfig({
  plugins: [docxCorpus(), viewerAddress(), welcomeContent(), buildId()],
  // Each end-to-end client keeps its own dependency cache: two dev servers sharing one (a second e2e run
  // alongside the first, or `pnpm dev`) can invalidate each other's, and a server that dies takes the run with it.
  cacheDir: process.env.WORD_CLIENT_PORT ? path.resolve(import.meta.dirname, `node_modules/.vite-e2e-${CLIENT_PORT}`) : undefined,
  // The layout worker is an ES module (it imports the docx and layout packages).
  worker: {
    format: 'es',
    rollupOptions: {
      output: {
        // The lazily loaded chunks (formats, dictionaries) import the code they share with the
        // worker. Left alone, that shared code stays in the worker's entry file, so those chunks
        // import the entry. Safari runs a worker's entry script again when it is imported, which
        // starts a second copy of the worker with no open document and takes over its messages.
        // The worker's code is kept in its own chunk, so the entry (layoutWorkerEntry.ts) is a stub
        // that nothing imports.
        // The desktop app's convert worker (src/desktop/convertWorker.ts) is the same: its formats are lazy chunks too, and so is
        // the live worker (src/live/liveWorker.ts).
        manualChunks: (id) => (/[\\/]src[\\/]layout[\\/]layoutWorker\.ts$/.test(id) ? 'layoutCore' : /[\\/]src[\\/]desktop[\\/]convertWorker\.ts$/.test(id) ? 'vaultCore' : /[\\/]src[\\/]live[\\/]liveWorker\.ts$/.test(id) ? 'liveCore' : undefined),
      },
    },
  },
  server: {
    port: CLIENT_PORT,
    // Never another port when this one is taken: the proxy below names it, and the server refuses saves from a page on any other.
    strictPort: true,
    // Forward API calls to the server package during development. The Worker sees its own address
    // (:3001), so it's told the one the browser is on, for origin checks and sign-in redirects.
    proxy: {
      // changeOrigin sends `Host: localhost:<API_PORT>`. Otherwise wrangler dev, which has the production
      // route configured, rewrites the browser's host wherever it appears in the headers, x-dev-origin
      // included, and the Worker then builds return addresses (checkout, sign-in) for golemdocs.com.
      '/api': { target: `http://localhost:${API_PORT}`, changeOrigin: true, ws: true, headers: { 'x-dev-origin': `http://localhost:${CLIENT_PORT}` } },
    },
  },
});
