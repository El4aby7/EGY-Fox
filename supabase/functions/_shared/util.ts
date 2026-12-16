// Helpers shared by the platform Edge Functions.
import { createClient } from 'npm:@supabase/supabase-js@2'

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

export const adminClient = () =>
  createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

export const GRAPH = `https://graph.facebook.com/${Deno.env.get('META_GRAPH_VERSION') ?? 'v23.0'}`

const enc = new TextEncoder()

export async function hmacSha256Hex(secret: string, data: Uint8Array | string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const bytes = typeof data === 'string' ? enc.encode(data) : data
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes))
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// Constant-time string compare (signatures).
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// Readable stand-in for non-text messages (photos, voice notes, ...).
export function attachmentLabel(type?: string, caption?: string): string {
  const labels: Record<string, string> = {
    image: '📷 Image', audio: '🎤 Voice/audio', video: '🎬 Video', file: '📎 File', document: '📎 File',
    sticker: '🙂 Sticker', location: '📍 Location', contacts: '👤 Contact', share: '🔗 Shared post', story_mention: '📣 Story mention',
  }
  const label = labels[type ?? ''] ?? `📎 ${type ?? 'Attachment'}`
  return caption ? `${label}: ${caption}` : label
}
