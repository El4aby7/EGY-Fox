// meta-webhook — receives Facebook Messenger, Instagram DM, Page/Instagram comment and WhatsApp Cloud API events.
//
// GET  : Meta's subscription check (hub.verify_token must equal META_VERIFY_TOKEN).
// POST : events, accepted only with a valid X-Hub-Signature-256 (HMAC of the raw body with
//        META_APP_SECRET). Without META_APP_SECRET every POST is refused (fail closed).
// Incoming messages go through ingest_inbound_service() → same assignment rules as everything else.
// Comments (Page "feed" field, Instagram "comments" field; ads included) go through ingest_comment_service().
// WhatsApp delivery statuses (sent/delivered/read/failed) update the outgoing message.
import { GRAPH, adminClient, attachmentLabel, hmacSha256Hex, json, safeEqual } from '../_shared/util.ts'

type Db = ReturnType<typeof adminClient>
// deno-lint-ignore no-explicit-any
type Any = any

Deno.serve(async (req) => {
  const url = new URL(req.url)

  if (req.method === 'GET') {
    const expected = Deno.env.get('META_VERIFY_TOKEN')
    if (
      expected &&
      url.searchParams.get('hub.mode') === 'subscribe' &&
      safeEqual(url.searchParams.get('hub.verify_token') ?? '', expected)
    ) {
      return new Response(url.searchParams.get('hub.challenge') ?? '', { status: 200 })
    }
    return new Response('forbidden', { status: 403 })
  }
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  const secret = Deno.env.get('META_APP_SECRET')
  if (!secret) return json({ error: 'not_configured' }, 503)
  const raw = new Uint8Array(await req.arrayBuffer())
  const header = req.headers.get('x-hub-signature-256') ?? ''
  if (!header.startsWith('sha256=') || !safeEqual(await hmacSha256Hex(secret, raw), header.slice(7))) {
    return json({ error: 'bad_signature' }, 401)
  }

  let payload: Any
  try {
    payload = JSON.parse(new TextDecoder().decode(raw))
  } catch {
    return json({ error: 'invalid_json' }, 400)
  }

  const db = adminClient()
  try {
    await handle(db, payload)
    await db.from('webhook_events').insert({ source: 'meta', payload })
    return new Response('EVENT_RECEIVED', { status: 200 })
  } catch (e) {
    await db.from('webhook_events').insert({ source: 'meta', payload, error: String(e) })
    return json({ error: 'processing_failed' }, 500) // Meta retries; message ids dedupe the retry
  }
})

async function handle(db: Db, payload: Any) {
  if (payload.object === 'page' || payload.object === 'instagram') {
    const platform = payload.object === 'page' ? 'facebook' : 'instagram'
    for (const entry of payload.entry ?? []) {
      for (const ev of entry.messaging ?? []) {
        const m = ev.message
        if (!m || m.is_echo) continue // echoes = our own outgoing messages
        const att = m.attachments?.[0]
        const body = m.text ?? attachmentLabel(att?.type)
        const senderId = String(ev.sender?.id ?? '')
        if (!senderId) continue
        const name = await nameIfNew(db, platform, senderId)
        await ingest(db, platform, senderId, name, body, m.mid)
      }
      for (const change of entry.changes ?? []) {
        const c = platform === 'facebook' ? pageComment(entry, change) : igComment(entry, change)
        if (!c) continue
        if (platform === 'instagram' && c.postId && !c.postUrl) c.postUrl = await igPermalink(c.postId)
        const { error } = await db.rpc('ingest_comment_service', {
          p_platform: platform,
          p_external_id: c.from,
          p_name: c.name,
          p_body: c.body,
          p_comment_id: c.commentId,
          p_post_id: c.postId,
          p_post_url: c.postUrl,
        })
        if (error) throw error
      }
    }
    return
  }

  if (payload.object === 'whatsapp_business_account') {
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const v = change.value ?? {}
        const names: Record<string, string> = {}
        for (const c of v.contacts ?? []) names[c.wa_id] = c.profile?.name ?? ''
        for (const m of v.messages ?? []) {
          const media = m[m.type] ?? {}
          const body =
            m.type === 'text' ? m.text?.body ?? ''
            : m.type === 'button' ? m.button?.text ?? ''
            : m.type === 'interactive' ? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? ''
            : attachmentLabel(m.type, media.caption)
          await ingest(db, 'whatsapp', String(m.from), names[m.from] ?? '', body || attachmentLabel(m.type), m.id)
        }
        for (const s of v.statuses ?? []) {
          if (!['sent', 'delivered', 'read', 'failed'].includes(s.status)) continue
          const { error } = await db.rpc('update_delivery_status', {
            p_platform_message_id: s.id,
            p_status: s.status,
            p_error: s.errors?.[0]?.title ?? s.errors?.[0]?.message ?? null,
          })
          if (error) throw error
        }
      }
    }
  }
}

async function ingest(db: Db, platform: string, externalId: string, name: string, body: string, mid?: string) {
  const { error } = await db.rpc('ingest_inbound_service', {
    p_platform: platform,
    p_external_id: externalId,
    p_name: name,
    p_body: body,
    p_platform_message_id: mid ?? null,
  })
  if (error) throw error
}

// Look up the sender's display name once, for a client we don't have a name for yet (best effort).
async function nameIfNew(db: Db, platform: 'facebook' | 'instagram', id: string): Promise<string> {
  const { data } = await db.from('clients').select('name').eq('platform', platform).eq('external_id', id).maybeSingle()
  if (data?.name) return data.name
  const token = platform === 'instagram' ? Deno.env.get('IG_ACCESS_TOKEN') ?? Deno.env.get('FB_PAGE_ACCESS_TOKEN') : Deno.env.get('FB_PAGE_ACCESS_TOKEN')
  if (!token) return ''
  const fields = platform === 'facebook' ? 'first_name,last_name' : 'name,username'
  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(id)}?fields=${fields}&access_token=${encodeURIComponent(token)}`)
    if (!res.ok) return ''
    const p = await res.json()
    return platform === 'facebook' ? [p.first_name, p.last_name].filter(Boolean).join(' ') : p.name || p.username || ''
  } catch {
    return ''
  }
}

type Comment = { from: string; name: string; body: string; commentId: string; postId: string | null; postUrl: string | null }

// Facebook Page "feed" change: only new comments by other people (not the Page's own replies).
function pageComment(entry: Any, change: Any): Comment | null {
  const v = change.value ?? {}
  if (change.field !== 'feed' || v.item !== 'comment' || v.verb !== 'add' || !v.comment_id) return null
  if (v.from?.id && String(v.from.id) === String(entry.id)) return null
  const postId = v.post_id ? String(v.post_id) : null
  return {
    // Without user details (permission not granted yet) each comment still arrives, as its own lead.
    from: v.from?.id ? String(v.from.id) : `comment-${v.comment_id}`,
    name: v.from?.name ?? '',
    body: v.message || attachmentLabel(v.photo ? 'image' : v.video ? 'video' : 'file'),
    commentId: String(v.comment_id),
    postId,
    postUrl: v.post?.permalink_url ?? (postId ? `https://www.facebook.com/${postId}` : null),
  }
}

// Instagram "comments" change: new comments by other accounts (not our own replies).
function igComment(entry: Any, change: Any): Comment | null {
  const v = change.value ?? {}
  if (change.field !== 'comments' || !v.id || !v.from?.id) return null
  if (String(v.from.id) === String(entry.id)) return null
  return {
    from: String(v.from.id),
    name: v.from.username ?? '',
    body: v.text || attachmentLabel('image'),
    commentId: String(v.id),
    postId: v.media?.id ? String(v.media.id) : null,
    postUrl: null,
  }
}

async function igPermalink(mediaId: string): Promise<string | null> {
  const token = Deno.env.get('IG_ACCESS_TOKEN') ?? Deno.env.get('FB_PAGE_ACCESS_TOKEN')
  if (!token) return null
  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(mediaId)}?fields=permalink&access_token=${encodeURIComponent(token)}`)
    if (!res.ok) return null
    return (await res.json()).permalink ?? null
  } catch {
    return null
  }
}
