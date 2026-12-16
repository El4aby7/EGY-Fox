import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

/** False when the build was made without Supabase settings; the app then shows a setup notice. */
export const isConfigured = Boolean(url && key)

export const supabase: SupabaseClient = createClient(
  url ?? 'http://localhost',
  key ?? 'missing-key',
  { auth: { persistSession: true, autoRefreshToken: true } },
)

/** Calls an Edge Function and turns `{ error }` responses into thrown Errors. */
// Ask the server to send queued outgoing messages now (fire and forget; safe to call often).
export function kickDelivery() {
  void supabase.functions.invoke('deliver-messages', { body: {} }).catch(() => undefined)
}

export async function callFunction<T = unknown>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body })
  if (error) {
    // FunctionsHttpError carries the JSON body in `context`.
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') {
      const payload = await ctx.json().catch(() => null)
      if (payload?.error) throw new Error(payload.error)
    }
    throw error
  }
  return data as T
}
