-- Comments on Facebook / Instagram posts and ads become leads in the same inbox.
--   * A comment is an incoming message of kind 'comment' (with the post it was on). It opens / reopens
--     the chat and is assigned like any DM, but it does NOT open the 24-hour DM window.
--   * Reps answer a comment publicly (kind 'public_reply', posted under the comment) or privately
--     (kind 'private_reply': Meta's one DM per comment, within 7 days).
--   * The private reply's response tells us the person's DM id; it is stored as the client's
--     linked_external_id so their later DMs land in the same chat instead of a new client.

alter table public.messages
  add column kind text not null default 'message'
    check (kind in ('message', 'comment', 'public_reply', 'private_reply')),
  add column reply_to uuid references public.messages (id) on delete set null,
  add column post_id  text,
  add column post_url text;
create index messages_reply_to_idx on public.messages (reply_to) where reply_to is not null;

alter table public.clients add column linked_external_id text;
create unique index clients_linked_external_idx
  on public.clients (platform, linked_external_id) where linked_external_id is not null;

-- ── Ingest: DMs and comments share one path ─────────────────────────────────
drop function private.ingest_inbound(public.platform, text, text, text, text);
create function private.ingest_inbound(
  p_platform public.platform,
  p_external_id text,
  p_name text,
  p_body text,
  p_platform_message_id text default null,
  p_kind text default 'message',
  p_post_id text default null,
  p_post_url text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client uuid;
  v_conv   uuid;
  v_status public.conversation_status;
  v_rep    uuid;
  v_msg    uuid;
  v_dm     boolean := p_kind = 'message';
begin
  if p_kind not in ('message', 'comment') then raise exception 'invalid_kind'; end if;
  perform pg_advisory_xact_lock(hashtext('egyfox.assign'));

  -- A DM from someone we first met through a comment (linked by a private reply) → same client.
  select id into v_client from public.clients
   where platform = p_platform and linked_external_id = p_external_id;

  if v_client is null then
    insert into public.clients (platform, external_id, name)
    values (p_platform, p_external_id, coalesce(trim(p_name), ''))
    on conflict (platform, external_id)
      do update set name = case when public.clients.name = '' then excluded.name else public.clients.name end
    returning id into v_client;
  end if;

  insert into public.conversations (client_id) values (v_client)
  on conflict (client_id) do nothing;

  select id, status, assigned_rep_id into v_conv, v_status, v_rep
    from public.conversations where client_id = v_client;

  insert into public.messages (conversation_id, direction, body, platform_message_id, kind, post_id, post_url)
  values (v_conv, 'in', p_body, p_platform_message_id, p_kind, p_post_id, p_post_url)
  on conflict (conversation_id, platform_message_id) do nothing
  returning id into v_msg;
  if v_msg is null then
    return v_conv;  -- webhook retry of something we already have
  end if;

  update public.conversations
     set status = 'open',
         unread_count = unread_count + 1,
         last_message_at = now(),
         last_inbound_at = case when v_dm then now() else last_inbound_at end,  -- comments don't open the DM window
         last_message_preview = left(case when v_dm then p_body else '💬 ' || p_body end, 140)
   where id = v_conv;

  if v_rep is null or v_status = 'closed' then
    perform private.assign_conversation(v_conv);
  end if;
  return v_conv;
end;
$$;
revoke all on function private.ingest_inbound(public.platform, text, text, text, text, text, text, text)
  from public, anon, authenticated;

-- Webhooks (service role): one comment.
create function public.ingest_comment_service(
  p_platform public.platform, p_external_id text, p_name text, p_body text,
  p_comment_id text, p_post_id text, p_post_url text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_platform not in ('facebook', 'instagram') then raise exception 'invalid_platform'; end if;
  return private.ingest_inbound(p_platform, p_external_id, p_name, p_body, p_comment_id, 'comment', p_post_id, p_post_url);
end;
$$;

-- Owner: try the comment flow without Meta.
create function public.simulate_comment(p_platform public.platform, p_external_id text, p_name text, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (private.is_active_user() and private.is_owner()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_platform not in ('facebook', 'instagram') then raise exception 'invalid_platform'; end if;
  if coalesce(trim(p_body), '') = '' or coalesce(trim(p_external_id), '') = '' then
    raise exception 'invalid_input';
  end if;
  return private.ingest_inbound(p_platform, trim(p_external_id), p_name, trim(p_body),
    'sim-c-' || gen_random_uuid(), 'comment', null, null);
end;
$$;

-- ── Reply to a comment ──────────────────────────────────────────────────────
create function public.reply_comment(p_comment uuid, p_body text, p_private boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conv    uuid;
  v_kind    text;
  v_created timestamptz;
  v_id      uuid;
begin
  select conversation_id, kind, created_at into v_conv, v_kind, v_created
    from public.messages where id = p_comment;
  if v_conv is null or v_kind <> 'comment' or not private.can_act_on(v_conv) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if coalesce(trim(p_body), '') = '' then raise exception 'empty_message'; end if;
  if p_private then
    -- Meta: one private reply per comment, within 7 days of the comment.
    if v_created < now() - interval '7 days' then raise exception 'private_reply_expired'; end if;
    if exists (select 1 from public.messages
                where reply_to = p_comment and kind = 'private_reply' and delivery <> 'failed') then
      raise exception 'private_reply_used';
    end if;
  end if;

  insert into public.messages (conversation_id, direction, body, sender_id, delivery, kind, reply_to)
  values (v_conv, 'out', trim(p_body), (select auth.uid()), 'pending',
          case when p_private then 'private_reply' else 'public_reply' end, p_comment)
  returning id into v_id;

  update public.conversations
     set last_message_at = now(), last_message_preview = left(trim(p_body), 140), unread_count = 0
   where id = v_conv;
  return v_id;
end;
$$;

-- ── Delivery: claims carry the kind and the comment being answered ──────────
drop function public.claim_pending_messages(integer);
create function public.claim_pending_messages(p_limit integer default 50)
returns table (
  id uuid, body text, platform public.platform, external_id text, client_name text,
  template_name text, template_language text, template_body text,
  kind text, comment_id text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with picked as (
    select m.id from public.messages m
     where m.direction = 'out'
       and (m.delivery = 'pending' or (m.delivery = 'sending' and m.sending_since < now() - interval '5 minutes'))
     order by m.created_at
     limit p_limit
     for update skip locked
  ), claimed as (
    update public.messages m set delivery = 'sending', sending_since = now(), delivery_error = null
      from picked where m.id = picked.id
    returning m.id, m.body, m.conversation_id, m.template_id, m.kind, m.reply_to
  )
  select c.id, c.body, cl.platform, cl.external_id, cl.name, t.name, t.language, t.body,
         c.kind, rc.platform_message_id
    from claimed c
    join public.conversations cv on cv.id = c.conversation_id
    join public.clients cl on cl.id = cv.client_id
    left join public.whatsapp_templates t on t.id = c.template_id
    left join public.messages rc on rc.id = c.reply_to;
end;
$$;

-- After a private reply: remember the person's DM id so their DMs join this chat.
-- Skipped when that DM id already belongs to another client (they had messaged us before).
create function public.link_dm_identity(p_message uuid, p_dm_id text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.clients cl
     set linked_external_id = p_dm_id
    from public.messages m
    join public.conversations cv on cv.id = m.conversation_id
   where m.id = p_message
     and cl.id = cv.client_id
     and cl.linked_external_id is null
     and cl.external_id <> p_dm_id
     and not exists (select 1 from public.clients o
                      where o.platform = cl.platform and (o.external_id = p_dm_id or o.linked_external_id = p_dm_id));
$$;

revoke all on function public.ingest_comment_service(public.platform, text, text, text, text, text, text),
  public.claim_pending_messages(integer), public.link_dm_identity(uuid, text)
  from public, anon, authenticated;
grant execute on function public.ingest_comment_service(public.platform, text, text, text, text, text, text),
  public.claim_pending_messages(integer), public.link_dm_identity(uuid, text)
  to service_role;

revoke all on function public.reply_comment(uuid, text, boolean), public.simulate_comment(public.platform, text, text, text)
  from public, anon;
grant execute on function public.reply_comment(uuid, text, boolean), public.simulate_comment(public.platform, text, text, text)
  to authenticated;
