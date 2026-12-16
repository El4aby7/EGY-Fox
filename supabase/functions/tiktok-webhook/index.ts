// tiktok-webhook — receives TikTok events.
//
// Verifies the TikTok-Signature header ("t=<unix>,s=<hex>", HMAC-SHA256 of "<t>.<raw body>" with
// TIKTOK_CLIENT_SECRET) and refuses events older than 5 minutes. Every verified event is stored in
// webhook_events. TikTok's direct-message API is only open to approved business partners and its
// event format must be confirmed against a real payload once access is granted; until then a message
// is ingested only when the event clearly carries a sender id and text (see extract()).
import { adminClient, hmacSha256Hex, json, safeEqual } from '../_shared/util.ts'

// deno-lint-ignore no-explicit-any
type Any = any

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  const secret = Deno.env.get('TIKTOK_CLIENT_SECRET')
  if (!secret) return json({ error: 'not_configured' }, 503)

  const raw = await req.text()
  const parts = Object.fromEntries(
    (req.headers.get('tiktok-signature') ?? '').split(',').map((kv) => kv.split('=') as [string, string]),
  )
  const ts = Number(parts.t)
  if (!ts || Math.abs(Date.now() / 1000 - ts) > 300) return json({ error: 'stale_or_missing_timestamp' }, 401)
  if (!parts.s || !safeEqual(await hmacSha256Hex(secret, `${parts.t}.${raw}`), parts.s)) {
    return json({ error: 'bad_signature' }, 401)
  }

  let payload: Any
  try {
    payload = JSON.parse(raw)
  } catch {
    return json({ error: 'invalid_json' }, 400)
  }

  const db = adminClient()
  const msg = extract(payload)
  let error: string | null = null
  if (msg) {
    const r = await db.rpc('ingest_inbound_service', {
      p_platform: 'tiktok',
      p_external_id: msg.senderId,
      p_name: msg.name,
      p_body: msg.text,
      p_platform_message_id: msg.id,
    })
    if (r.error) error = r.error.message
  }
  await db.from('webhook_events').insert({ source: 'tiktok', payload, error: error ?? (msg ? null : 'not_a_message_or_unknown_format') })
  return error ? json({ error: 'processing_failed' }, 500) : json({ ok: true })
})

// TikTok wraps event data as a JSON string in `content`. Accept only an unambiguous message shape.
function extract(p: Any): { senderId: string; name: string; text: string; id: string | null } | null {
  let c: Any = p?.content
  if (typeof c === 'string') {
    try {
      c = JSON.parse(c)
    } catch {
      return null
    }
  }
  const senderId = c?.from_user_id ?? c?.sender?.id ?? c?.from?.id
  const text = c?.text ?? c?.message?.text ?? c?.content?.text
  if (!senderId || typeof text !== 'string' || !text) return null
  return {
    senderId: String(senderId),
    name: String(c?.from_user_name ?? c?.sender?.display_name ?? ''),
    text,
    id: c?.message_id ?? c?.msg_id ?? null,
  }
}
