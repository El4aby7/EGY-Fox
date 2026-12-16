-- Step 5: real platform traffic.
--   * Webhook Edge Functions (service role) push incoming messages through ingest_inbound_service().
--   * The deliver-messages Edge Function claims pending outgoing messages, sends them through the
--     platform API and records the result; WhatsApp status webhooks move them to delivered/read.
--   * Raw webhook payloads are kept for debugging (owner-readable).

alter table public.messages drop constraint messages_delivery_check;
alter table public.messages
  add constraint messages_delivery_check
    check (delivery in ('received', 'pending', 'sending', 'sent', 'delivered', 'read', 'failed')),
  add column delivery_error text,
  add column sending_since  timestamptz;
create index messages_pending_idx on public.messages (created_at) where delivery in ('pending', 'sending');
create index messages_platform_id_idx on public.messages (platform_message_id) where platform_message_id is not null;

-- ── Raw webhook log ─────────────────────────────────────────────────────────
create table public.webhook_events (
  id          bigint generated always as identity primary key,
  source      text not null,             -- 'meta' | 'tiktok'
  payload     jsonb not null,
  error       text,
  received_at timestamptz not null default now()
);
create index webhook_events_received_idx on public.webhook_events (received_at desc);
alter table public.webhook_events enable row level security;
create policy "owner reads webhook log" on public.webhook_events for select to authenticated
  using ((select private.is_active_user()) and (select private.is_owner()));
revoke all on public.webhook_events from anon;
revoke insert, update, delete on public.webhook_events from authenticated;

-- ── Service-role API (Edge Functions only) ──────────────────────────────────
create function public.ingest_inbound_service(
  p_platform public.platform, p_external_id text, p_name text, p_body text, p_platform_message_id text
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select private.ingest_inbound(p_platform, p_external_id, p_name, p_body, p_platform_message_id);
$$;

-- Claim up to p_limit messages to send. SKIP LOCKED + the 'sending' state stop two runs sending
-- the same message; a claim older than 5 minutes (crashed run) is picked up again.
create function public.claim_pending_messages(p_limit integer default 50)
returns table (
  id uuid, body text, platform public.platform, external_id text, client_name text,
  template_name text, template_language text, template_body text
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
    returning m.id, m.body, m.conversation_id, m.template_id
  )
  select c.id, c.body, cl.platform, cl.external_id, cl.name, t.name, t.language, t.body
    from claimed c
    join public.conversations cv on cv.id = c.conversation_id
    join public.clients cl on cl.id = cv.client_id
    left join public.whatsapp_templates t on t.id = c.template_id;
end;
$$;

-- Result of a send attempt. 'pending' = platform not connected yet: release the claim, try later.
create function public.mark_delivery(p_id uuid, p_status text, p_platform_message_id text default null, p_error text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.messages
     set delivery = p_status,
         platform_message_id = coalesce(p_platform_message_id, platform_message_id),
         delivery_error = p_error,
         sending_since = null
   where id = p_id;
$$;

-- WhatsApp status webhook: sent → delivered → read (never backwards), or failed.
create function public.update_delivery_status(p_platform_message_id text, p_status text, p_error text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.messages
     set delivery = p_status, delivery_error = coalesce(p_error, delivery_error)
   where platform_message_id = p_platform_message_id and direction = 'out'
     and (p_status = 'failed'
          or array_position(array['sending', 'sent', 'delivered', 'read'], p_status)
             > coalesce(array_position(array['sending', 'sent', 'delivered', 'read'], delivery), 0));
$$;

revoke all on function public.ingest_inbound_service(public.platform, text, text, text, text),
  public.claim_pending_messages(integer), public.mark_delivery(uuid, text, text, text),
  public.update_delivery_status(text, text, text)
  from public, anon, authenticated;
grant execute on function public.ingest_inbound_service(public.platform, text, text, text, text),
  public.claim_pending_messages(integer), public.mark_delivery(uuid, text, text, text),
  public.update_delivery_status(text, text, text)
  to service_role;

-- ── Reps: retry a failed message ────────────────────────────────────────────
create function public.retry_message(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conv uuid;
begin
  select conversation_id into v_conv from public.messages where id = p_id and delivery = 'failed' and direction = 'out';
  if v_conv is null or not private.can_act_on(v_conv) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.messages set delivery = 'pending', delivery_error = null where id = p_id;
end;
$$;
revoke all on function public.retry_message(uuid) from public, anon;
grant execute on function public.retry_message(uuid) to authenticated;

