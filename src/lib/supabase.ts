import { createClient } from '@supabase/supabase-js'

/* Supabase client of the prototype.
 *
 * LE Platform (src/lib/supabase.ts) throws when VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are
 * missing. The prototype instead falls back to the LOCAL backend: the client points at the
 * page's own origin, where the Vite dev server answers /functions/v1/* (dev/localFunctions.ts).
 * That way profVoice.ts and every `supabase.functions.invoke(...)` call stay byte-identical to
 * the platform. Database tables are not used by the prototype.
 */
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const BACKEND: 'supabase' | 'local' = supabaseUrl && supabaseAnonKey ? 'supabase' : 'local'

const url = BACKEND === 'supabase' ? supabaseUrl! : window.location.origin
/** Placeholder only; the local backend checks no key. */
export const ANON_KEY = BACKEND === 'supabase' ? supabaseAnonKey! : 'local-dev-no-key'
/** Base URL of the Edge Functions (Supabase project or the local stand-in). */
export const FUNCTIONS_BASE = `${url}/functions/v1`

export const supabase = createClient(url, ANON_KEY, {
  auth: BACKEND === 'supabase' ? undefined : { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
})

// Same helper as the platform: direct fetch() calls to Edge Functions carry the user's token.
export async function functionAuthHeaders(): Promise<Record<string, string>> {
  const { data: { session } } = await supabase.auth.getSession()
  return {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${session?.access_token ?? ANON_KEY}`,
  }
}
