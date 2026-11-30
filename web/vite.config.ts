// Builds the page into dist/web, which `skeinwise serve` hands out. `pnpm dev:web` runs Vite against a server
// already started with `skeinwise serve` on the default port.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { thirdPartyLicenses } from '../release/third-party.ts';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  // The licences of the packages the page bundles, in dist/web/third-party-licenses.txt: the minified page keeps none.
  plugins: [thirdPartyLicenses()],
  build: {
    outDir: fileURLToPath(new URL('../dist/web', import.meta.url)),
    emptyOutDir: true,
    target: 'es2022',
    rolldownOptions: {
      output: {
        // three.js comes as two files, its core and its renderer. Each gets its own chunk, so neither passes Vite's
        // size warning; the scene imports both, and all three load together the first time the brain is drawn. The
        // two addons the Neural view uses (OrbitControls, BufferGeometryUtils) get a chunk of their own, so the Graph
        // never loads them.
        codeSplitting: {
          groups: [
            { test: /node_modules[\\/]three[\\/]examples[\\/]jsm[\\/]/, name: 'three-addons', priority: 1, includeDependenciesRecursively: false },
            {
              test: /node_modules[\\/]three[\\/]build[\\/]/,
              name: (id) => (/three\.core\.js$/.test(id) ? 'three-core' : 'three-renderer'),
            },
          ],
        },
      },
    },
  },
  server: {
    port: 5319,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:7319',
        changeOrigin: true,
        configure: (proxy) => proxy.on('proxyReq', (req) => req.removeHeader('origin')),
      },
    },
  },
});
