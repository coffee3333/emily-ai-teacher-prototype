import Anthropic from '@anthropic-ai/sdk'
import { supabase, FUNCTIONS_BASE, ANON_KEY as PROXY_ANON_KEY } from './supabase'

// Der echte Anthropic-API-Key liegt NICHT mehr im Browser. Alle KI-Aufrufe laufen
// über die Supabase Edge Function `anthropic` (supabase/functions/anthropic/index.ts),
// die den Key serverseitig injiziert und nur eingeloggte Nutzer durchlaesst.
//
// Der SDK-Client zeigt dazu per `baseURL` auf die Edge Function statt auf
// api.anthropic.com. Der `apiKey` hier ist nur ein Platzhalter; der Proxy ersetzt
// den x-api-key-Header serverseitig durch den echten Key.
// PROTOTYPE CHANGE (only one in this file): base URL and anon key come from supabase.ts, so the
// same client works against a Supabase project OR the local stand-in (dev/localFunctions.ts).
// Platform original: `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/anthropic`.
const PROXY_BASE_URL = `${FUNCTIONS_BASE}/anthropic`
const ANON_KEY = PROXY_ANON_KEY

export function createAnthropicClient(maxRetries = 2): Anthropic {
  return new Anthropic({
    apiKey: 'proxied-via-edge-function', // Platzhalter, nie der echte Key
    baseURL: PROXY_BASE_URL,
    maxRetries,
    // Ohne dieses Flag verweigert das SDK den Lauf im Browser. Hier unkritisch,
    // weil kein echter Key im Client liegt.
    dangerouslyAllowBrowser: true,
    // Jeder Request bekommt das aktuelle (ggf. automatisch erneuerte) User-Token,
    // damit der Proxy den Aufrufer als eingeloggt verifizieren kann.
    fetch: (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token ?? ANON_KEY
      const headers = new Headers(init?.headers)
      headers.set('Authorization', `Bearer ${token}`)
      headers.set('apikey', ANON_KEY)
      return fetch(input, { ...init, headers })
    }) as unknown as typeof fetch,
  })
}
