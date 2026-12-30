import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

// https://vite.dev/config/
export default defineConfig(({ mode, command }) => {
  // Extra hostnames the dev server answers to, e.g. an https tunnel for testing Instagram/Facebook login locally.
  const env = loadEnv(mode, process.cwd(), '')
  const allowedHosts = (env.DEV_ALLOWED_HOSTS || '.trycloudflare.com').split(',').map((h) => h.trim()).filter(Boolean)

  // The number of this build: in every HTML page, and in dist/version.json for the server (src/services/appVersion.ts).
  const build = command === 'build' ? String(Date.now()) : `dev-${Date.now()}`

  return {
  plugins: [
    react(),
    {
      name: 'app-build',
      transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'app-build', content: build }, injectTo: 'head-prepend' as const }],
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build }) })
      },
    },
    // Dev only: serve the landing page at /, the manual at /manual/, the privacy policy at /privacy/ and support at /support/, as Express does in production.
    {
      name: 'static-page-folders',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const old = req.url?.match(/^\/welcome(?:\/|\/index\.html)?(\?.*)?$/)
          if (old) {
            res.statusCode = 301
            res.setHeader('Location', `/${old[1] ?? ''}`)
            return res.end()
          }
          const root = req.url?.match(/^\/(\?.*)?$/)
          if (root) req.url = `/welcome/index.html${root[1] ?? ''}`
          const m = req.url?.match(/^\/manual\/?(\?.*)?$/)
          if (m) req.url = `/manual/index.html${m[1] ?? ''}`
          const pv = req.url?.match(/^\/privacy\/?(\?.*)?$/)
          if (pv) req.url = `/privacy/index.html${pv[1] ?? ''}`
          const sp = req.url?.match(/^\/support\/?(\?.*)?$/)
          if (sp) req.url = `/support/index.html${sp[1] ?? ''}`
          next()
        })
      },
    },
  ],
  // Four pages: the React app, the landing page (built to dist/welcome/, served at /), the
  // privacy policy (dist/privacy/, served at /privacy/) and support (dist/support/, served at /support/).
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        welcome: fileURLToPath(new URL('./welcome/index.html', import.meta.url)),
        privacy: fileURLToPath(new URL('./privacy/index.html', import.meta.url)),
        support: fileURLToPath(new URL('./support/index.html', import.meta.url)),
      },
      output: {
        // The chart library changes far less often than app code: it gets its own long-cached file,
        // downloaded once (and only by pages that draw charts) instead of being repeated per page.
        codeSplitting: {
          groups: [
            { name: 'charts', includeDependenciesRecursively: false, test: /node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor|internmap|decimal\.js-light|es-toolkit|@reduxjs|redux|immer|reselect|react-redux|eventemitter3|use-sync-external-store)[\\/]/ },
          ],
        },
      },
    },
  },
  // Agent worktrees under .claude/ hold copies of the repo; their tests are not this checkout's.
  test: { exclude: ['**/node_modules/**', '**/dist/**', '.claude/**'] },
  server: {
    port: 5173,
    allowedHosts,
    proxy: {
      '/api': {
        target: 'http://localhost:5001',
        changeOrigin: true,
        secure: false,
        configure: (proxy) => {
          proxy.on('error', (err, _req, res) => {
            console.warn('⚠️ [Vite Proxy] Backend connection failed:', err.message);
            if (res && 'writeHead' in res && !res.headersSent) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  error: 'Backend API server at port 5001 is offline or restarting.',
                  detail: err.message,
                })
              );
            }
          });
        },
      },
      '/api-docs': {
        target: 'http://localhost:5001',
        changeOrigin: true,
        secure: false,
      },
    },
  },
  }
})
