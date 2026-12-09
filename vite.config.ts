import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { localFunctions } from './dev/localFunctions'

// Same plugins as the LE Platform (react + tailwindcss). The only addition is the
// dev-only `localFunctions` plugin: when no Supabase project is configured, the dev and
// preview servers answer /functions/v1/anthropic and /functions/v1/prof-voice themselves,
// with keys read server-side from .env.local (never VITE_-prefixed, never in the bundle).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const useSupabase = !!(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY)
  // PROTOTYPE (Team 2): lessons, Emily's voice and the tutor come from the backend (backend/, FastAPI).
  const backend = { '/api': { target: env.EMILY_BACKEND_URL || 'http://127.0.0.1:8890', changeOrigin: false } }
  return {
    plugins: [react(), tailwindcss(), ...(useSupabase ? [] : [localFunctions(env)])],
    server: { proxy: backend },
    preview: { proxy: backend },
  }
})
