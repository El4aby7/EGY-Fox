// deliver-messages — sends pending outgoing messages through the platform APIs.
//
// Called by the app (any active user's JWT) right after a reply or mass message, and when the inbox
// opens, so the queue keeps moving. Claims messages with claim_pending_messages() (no double sends),
// then marks each sent / failed. A platform without credentials leaves its messages pending.
//
// Secrets: WA_ACCESS_TOKEN + WA_PHONE_NUMBER_ID (WhatsApp Cloud API), FB_PAGE_ACCESS_TOKEN (Messenger),
//          IG_ACCESS_TOKEN (Instagram; falls back to the page token). TikTok: not available yet.
import { GRAPH, adminClient, cors, json } from '../_shared/util.ts'

type Claimed = {
  id: string
  body: string
  platform: 'facebook' | 'instagram' | 'whatsapp' | 'tiktok'
  external_id: string
  client_name: string
  template_name: string | null
  template_language: string | null
  template_body: string | null
}
type Result = { status: 'sent' | 'failed' | 'pending'; id?: string; error?: string }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  const db = adminClient()
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: u } = await db.auth.getUser(token)
  if (!u?.user) return json({ error: 'unauthorized' }, 401)
  const { data: caller } = await db.from('profiles').select('is_active').eq('id', u.user.id).single()
  if (!caller?.is_active) return json({ error: 'forbidden' }, 403)

  const { data, error } = await db.rpc('claim_pending_messages', { p_limit: 100 })
  if (error) return json({ error: error.message }, 500)

  const counts = { sent: 0, failed: 0, pending: 0 }
  for (const m of (data ?? []) as Claimed[]) {
    let r: Result
    try {
      r = await send(m)
    } catch (e) {
      r = { status: 'failed', error: String(e).slice(0, 300) }
    }
    counts[r.status]++
    await db.rpc('mark_delivery', { p_id: m.id, p_status: r.status, p_platform_message_id: r.id ?? null, p_error: r.error ?? null })
  }
  return json(counts)
})

async function send(m: Claimed): Promise<Result> {
  switch (m.platform) {
    case 'whatsapp':
      return sendWhatsApp(m)
    case 'facebook':
      return sendMessenger(m, Deno.env.get('FB_PAGE_ACCESS_TOKEN'))
    case 'instagram':
      return sendMessenger(m, Deno.env.get('IG_ACCESS_TOKEN') ?? Deno.env.get('FB_PAGE_ACCESS_TOKEN'))
    default:
      return { status: 'pending' } // TikTok sending isn't connected yet
  }
}

async function sendWhatsApp(m: Claimed): Promise<Result> {
  const token = Deno.env.get('WA_ACCESS_TOKEN')
  const phoneId = Deno.env.get('WA_PHONE_NUMBER_ID')
  if (!token || !phoneId) return { status: 'pending' }

  const message = m.template_name
    ? {
        type: 'template',
        template: {
          name: m.template_name,
          language: { code: m.template_language ?? 'ar' },
          ...(m.template_body?.includes('{{1}}')
            ? { components: [{ type: 'body', parameters: [{ type: 'text', text: m.client_name || '-' }] }] }
            : {}),
        },
      }
    : { type: 'text', text: { body: m.body, preview_url: false } }

  const res = await fetch(`${GRAPH}/${phoneId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: m.external_id, ...message }),
  })
  const out = await res.json().catch(() => ({}))
  if (!res.ok) return { status: 'failed', error: out.error?.message ?? `HTTP ${res.status}` }
  return { status: 'sent', id: out.messages?.[0]?.id }
}

// Messenger and Instagram share the Send API (page access token; Instagram via the linked page).
async function sendMessenger(m: Claimed, token: string | undefined): Promise<Result> {
  if (!token) return { status: 'pending' }
  const res = await fetch(`${GRAPH}/me/messages?access_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient: { id: m.external_id }, messaging_type: 'RESPONSE', message: { text: m.body } }),
  })
  const out = await res.json().catch(() => ({}))
  if (!res.ok) return { status: 'failed', error: out.error?.message ?? `HTTP ${res.status}` }
  return { status: 'sent', id: out.message_id }
}
