// deliver-messages — sends pending outgoing messages through the platform APIs.
//
// Called by the app (any active user's JWT) right after a reply or mass message, and when the inbox
// opens, so the queue keeps moving. Claims messages with claim_pending_messages() (no double sends),
// then marks each sent / failed. A platform without credentials leaves its messages pending.
//
// Comment replies (public, or Meta's one private reply per comment) use the same page / Instagram token.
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
  kind: 'message' | 'public_reply' | 'private_reply'
  comment_id: string | null // platform id of the comment being answered
}
type Result = { status: 'sent' | 'failed' | 'pending'; id?: string; error?: string; dmId?: string }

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
    // Private reply → Meta tells us the person's DM id; link it so their DMs join this chat.
    if (r.dmId) await db.rpc('link_dm_identity', { p_message: m.id, p_dm_id: r.dmId })
  }
  return json(counts)
})

function pageToken(platform: string) {
  return platform === 'instagram'
    ? Deno.env.get('IG_ACCESS_TOKEN') ?? Deno.env.get('FB_PAGE_ACCESS_TOKEN')
    : Deno.env.get('FB_PAGE_ACCESS_TOKEN')
}

async function send(m: Claimed): Promise<Result> {
  if (m.kind === 'public_reply' || m.kind === 'private_reply') return sendCommentReply(m)
  switch (m.platform) {
    case 'whatsapp':
      return sendWhatsApp(m)
    case 'facebook':
      return sendMessenger(m, pageToken('facebook'))
    case 'instagram':
      return sendMessenger(m, pageToken('instagram'))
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

// Replies to Facebook / Instagram comments.
//   public  → posted under the comment (FB: /{comment}/comments, IG: /{comment}/replies)
//   private → Meta's single private reply: a DM addressed by comment id (Send API)
async function sendCommentReply(m: Claimed): Promise<Result> {
  if (m.platform === 'tiktok') return { status: 'pending' } // TikTok comment replies: connected once API access is granted
  if (m.platform !== 'facebook' && m.platform !== 'instagram') return { status: 'failed', error: 'comments_not_supported' }
  if (!m.comment_id) return { status: 'failed', error: 'comment_id_missing' }
  if (m.comment_id.startsWith('sim-')) return { status: 'pending' } // simulator comment: nothing to send to
  const token = pageToken(m.platform)
  if (!token) return { status: 'pending' }

  const res =
    m.kind === 'public_reply'
      ? await fetch(
          `${GRAPH}/${encodeURIComponent(m.comment_id)}/${m.platform === 'facebook' ? 'comments' : 'replies'}?access_token=${encodeURIComponent(token)}`,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: m.body }) },
        )
      : await fetch(`${GRAPH}/me/messages?access_token=${encodeURIComponent(token)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ recipient: { comment_id: m.comment_id }, message: { text: m.body } }),
        })
  const out = await res.json().catch(() => ({}))
  if (!res.ok) return { status: 'failed', error: out.error?.message ?? `HTTP ${res.status}` }
  return m.kind === 'public_reply'
    ? { status: 'sent', id: out.id }
    : { status: 'sent', id: out.message_id, dmId: out.recipient_id ? String(out.recipient_id) : undefined }
}
