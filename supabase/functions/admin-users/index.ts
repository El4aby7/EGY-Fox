// admin-users — account management (needs the service role, so it can't run in the browser).
// Any active user:
//   update_self   { current_password, full_name?, email?, new_password? }  ("My account" page)
// Owner only:
//   create        { email, password, full_name, receive_when_active? }
//   set_active    { user_id, active }      deactivate = block login + mark offline
//   set_password  { user_id, password }
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const BAN_FOREVER = '876000h' // ~100 years; 'none' lifts it

// Before an email is saved: written correctly AND its domain really accepts mail (has MX records),
// so typos like "gmial.com" or "gmail.con" are caught. No email is sent.
async function emailProblem(email: string): Promise<string | null> {
  if (!/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(email)) return 'invalid_email'
  const domain = email.split('@')[1]
  try {
    const mx = await Deno.resolveDns(domain, 'MX')
    const real = mx.filter((r) => r.exchange && r.exchange !== '.' && r.exchange !== '')
    return real.length ? null : 'email_domain_invalid'
  } catch (e) {
    // "No such domain / no MX" means it can't receive mail; a DNS hiccup shouldn't block the owner.
    return e instanceof Deno.errors.NotFound ? 'email_domain_invalid' : null
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  // Who is calling? Must be an active user; most actions need the owner.
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: userData, error: userErr } = await admin.auth.getUser(token)
  if (userErr || !userData.user) return json({ error: 'unauthorized' }, 401)

  const { data: caller } = await admin
    .from('profiles')
    .select('role, is_active')
    .eq('id', userData.user.id)
    .single()
  if (!caller || !caller.is_active) return json({ error: 'forbidden' }, 403)

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json({ error: 'invalid_json' }, 400)
  }

  if (body.action === 'update_self') return updateSelf(admin, userData.user, body)
  if (caller.role !== 'owner') return json({ error: 'forbidden' }, 403)

  switch (body.action) {
    case 'create': {
      const email = String(body.email ?? '').trim().toLowerCase()
      const password = String(body.password ?? '')
      const full_name = String(body.full_name ?? '').trim()
      const emailErr = await emailProblem(email)
      if (emailErr) return json({ error: emailErr }, 400)
      if (password.length < 8) return json({ error: 'weak_password' }, 400)
      if (!full_name) return json({ error: 'name_required' }, 400)

      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name },
        app_metadata: {
          role: 'rep',
          created_by_admin: true,
          receive_when_active: Boolean(body.receive_when_active),
        },
      })
      if (error) return json({ error: /already/i.test(error.message) ? 'email_taken' : error.message }, 400)

      // Auth writes app_metadata after the row insert, so the profile trigger can't see
      // created_by_admin yet. Activate the profile explicitly here.
      const { error: profErr } = await admin
        .from('profiles')
        .update({ is_active: true, role: 'rep', full_name, receive_when_active: Boolean(body.receive_when_active) })
        .eq('id', data.user.id)
      if (profErr) {
        await admin.auth.admin.deleteUser(data.user.id) // don't leave a half-created rep behind
        return json({ error: profErr.message }, 500)
      }
      return json({ id: data.user.id })
    }

    case 'set_active': {
      const user_id = String(body.user_id ?? '')
      const active = Boolean(body.active)
      if (!user_id) return json({ error: 'user_id_required' }, 400)
      if (user_id === userData.user.id) return json({ error: 'cannot_change_self' }, 400)

      const { data: target } = await admin.from('profiles').select('role').eq('id', user_id).single()
      if (!target) return json({ error: 'not_found' }, 404)
      if (target.role === 'owner') return json({ error: 'cannot_deactivate_owner' }, 400)

      const { error: banErr } = await admin.auth.admin.updateUserById(user_id, {
        ban_duration: active ? 'none' : BAN_FOREVER,
      })
      if (banErr) return json({ error: banErr.message }, 400)

      const patch = active ? { is_active: true } : { is_active: false, is_online: false }
      const { error } = await admin.from('profiles').update(patch).eq('id', user_id)
      if (error) return json({ error: error.message }, 400)
      // The profiles trigger (0004_inbox.sql) returns a deactivated rep's open chats to the queue.
      return json({ ok: true })
    }

    case 'set_password': {
      const user_id = String(body.user_id ?? '')
      const password = String(body.password ?? '')
      if (!user_id) return json({ error: 'user_id_required' }, 400)
      if (password.length < 8) return json({ error: 'weak_password' }, 400)
      const { error } = await admin.auth.admin.updateUserById(user_id, { password })
      if (error) return json({ error: error.message }, 400)
      return json({ ok: true })
    }

    default:
      return json({ error: 'unknown_action' }, 400)
  }
})

// "My account": change your own name, email or password. Email/password changes need the
// current password. Emails are switched directly (no confirmation mail: the project has no SMTP).
async function updateSelf(
  admin: ReturnType<typeof createClient>,
  user: { id: string; email?: string },
  body: Record<string, unknown>,
) {
  const full_name = body.full_name === undefined ? undefined : String(body.full_name).trim()
  const email = body.email === undefined ? undefined : String(body.email).trim().toLowerCase()
  const new_password = body.new_password === undefined ? undefined : String(body.new_password)
  const changingEmail = email !== undefined && email !== user.email
  const changingPassword = new_password !== undefined && new_password !== ''

  if (full_name !== undefined && !full_name) return json({ error: 'name_required' }, 400)
  if (changingEmail) {
    const emailErr = await emailProblem(email!)
    if (emailErr) return json({ error: emailErr }, 400)
  }
  if (changingPassword && new_password!.length < 8) return json({ error: 'weak_password' }, 400)

  if (changingEmail || changingPassword) {
    // Verify the current password with a throwaway session, then revoke just that session.
    const check = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { error } = await check.auth.signInWithPassword({
      email: user.email!,
      password: String(body.current_password ?? ''),
    })
    if (error) return json({ error: 'wrong_password' }, 400)
    await check.auth.signOut({ scope: 'local' })
  }

  const attrs: Record<string, unknown> = {}
  if (changingEmail) Object.assign(attrs, { email, email_confirm: true })
  if (changingPassword) attrs.password = new_password
  if (full_name !== undefined) attrs.user_metadata = { full_name }
  if (Object.keys(attrs).length) {
    const { error } = await admin.auth.admin.updateUserById(user.id, attrs)
    if (error) return json({ error: /already|exists|registered/i.test(error.message) ? 'email_taken' : error.message }, 400)
  }

  const patch: Record<string, unknown> = {}
  if (changingEmail) patch.email = email
  if (full_name !== undefined) patch.full_name = full_name
  if (Object.keys(patch).length) {
    const { error } = await admin.from('profiles').update(patch).eq('id', user.id)
    if (error) return json({ error: error.message }, 500)
  }
  return json({ ok: true })
}
