import { defineConfig, loadEnv } from 'vite'
import { discovery } from './supabase/functions/_shared/youtube.ts'
import { localLaya } from './server/local-laya.ts'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const discover = discovery(env.YOUTUBE_API_KEY ?? '')
  const suggest = localLaya(env.LAYA_PYTHON)
  return {
    plugins: [{
      name: 'local-curator-api',
      configureServer(server) {
        server.middlewares.use('/api/laya-review', async (request, response) => {
          response.setHeader('Content-Type', 'application/json')
          response.setHeader('Cache-Control', 'no-store')
          if (request.method !== 'POST' || request.headers['x-framedna'] !== 'review') {
            response.statusCode = 405
            response.end(JSON.stringify({ error: 'Use Ask Laya in the curator.' }))
            return
          }
          try {
            response.end(JSON.stringify(await suggest(request)))
          } catch (error) {
            response.statusCode = 503
            response.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Laya is unavailable.' }))
          }
        })
        server.middlewares.use('/api/mkbhd', async (request, response) => {
          response.setHeader('Content-Type', 'application/json')
          response.setHeader('Cache-Control', 'no-store')
          if (request.method !== 'POST' || request.headers['x-framedna'] !== 'import') {
            response.statusCode = 405
            response.end(JSON.stringify({ error: 'Import from Discover in the curator.' }))
            return
          }
          try {
            const query = new URL(request.url ?? '/', 'http://localhost').searchParams
            response.end(JSON.stringify(await discover(query.get('action'), query.get('value'), query.get('years'),
              query.get('category') ?? '', query.get('cursor') ?? undefined, query.get('format') ?? undefined)))
          } catch (error) {
            response.statusCode = 502
            response.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Import failed.' }))
          }
        })
      },
    }],
    server: {
      // Deny local settings and reviewer artifacts even if the dev server is shared.
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.framedna-private/**', '**/laya/**'] },
    },
  }
})
