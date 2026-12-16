-- Step 2: unified inbox + automatic chat assignment.
--
-- Rules (from the client):
--   * Every client has one conversation thread; it is given to ONE rep.
--   * New client      → the eligible rep with the fewest open chats (ties: longest since last assignment).
--   * Returning client → the same rep as before, as long as that rep's account is still active.
--   * Eligible rep    → active AND (online with a heartbeat in the last 3 min OR owner allowed
--                       "receive while active").
--   * No eligible rep → the chat waits unassigned and is handed out as soon as a rep becomes eligible.
--   * Deactivated rep → their open chats go back to the queue automatically.
-- All writes go through security-definer functions; clients can only read what RLS allows.

create type public.platform as enum ('facebook', 'instagram', 'whatsapp', 'tiktok');
create type public.conversation_status as enum ('open', 'closed');
create type public.message_direction as enum ('in', 'out');

alter table public.profiles add column last_assigned_at timestamptz;

-- ── Tables ──────────────────────────────────────────────────────────────────
create table public.clients (
  id           uuid primary key default gen_random_uuid(),
  platform     public.platform not null,
  external_id  text not null,                -- sender id on that platform (PSID, IG id, phone, ...)
  name         text not null default '',
  rep_id       uuid references public.profiles (id) on delete set null,  -- "their" rep (sticky)
  category_id  uuid references public.categories (id) on delete set null,
  created_at   timestamptz not null default now(),
  unique (platform, external_id)
);
create index clients_rep_idx on public.clients (rep_id);
create index clients_created_idx on public.clients (created_at);

create table public.conversations (
  id                    uuid primary key default gen_random_uuid(),
  client_id             uuid not null unique references public.clients (id) on delete cascade,
  status                public.conversation_status not null default 'open',
  assigned_rep_id       uuid references public.profiles (id) on delete set null,
  unread_count          integer not null default 0,
  last_message_at       timestamptz not null default now(),
  last_message_preview  text not null default '',
  last_inbound_at       timestamptz,          -- Meta/WhatsApp 24-hour reply window starts here
  created_at            timestamptz not null default now()
);
create index conversations_rep_status_idx on public.conversations (assigned_rep_id, status);
create index conversations_status_last_idx on public.conversations (status, last_message_at desc);

create table public.messages (
  id                   uuid primary key default gen_random_uuid(),
  conversation_id      uuid not null references public.conversations (id) on delete cascade,
  direction            public.message_direction not null,
  body                 text not null,
  sender_id            uuid references public.profiles (id) on delete set null,  -- rep, for 'out'
  platform_message_id  text,                -- dedupes webhook retries
  delivery             text not null default 'received'
                       check (delivery in ('received', 'pending', 'sent', 'failed')),
  created_at           timestamptz not null default now(),
  unique (conversation_id, platform_message_id)
);
create index messages_conv_created_idx on public.messages (conversation_id, created_at);

-- ── RLS: owner sees everything, a rep sees only their own clients/chats ─────
alter table public.clients enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

create policy "read own or all (owner) clients" on public.clients for select to authenticated
  using ((select private.is_active_user()) and ((select private.is_owner()) or rep_id = (select auth.uid())));

create policy "read own or all (owner) conversations" on public.conversations for select to authenticated
  using ((select private.is_active_user()) and ((select private.is_owner()) or assigned_rep_id = (select auth.uid())));

-- Visible conversation ⇒ visible messages (the subquery applies the conversations policy).
create policy "read messages of visible conversations" on public.messages for select to authenticated
  using (exists (select 1 from public.conversations c where c.id = conversation_id));

revoke all on public.clients, public.conversations, public.messages from anon;
revoke insert, update, delete on public.clients, public.conversations, public.messages from authenticated;

-- ── Assignment core (private: not callable through the API) ─────────────────
create function private.assign_conversation(p_conv uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client uuid;
  v_sticky uuid;
  v_rep    uuid;
begin
  -- One assignment at a time, so two chats arriving together can't both pick the same "least busy" rep.
  perform pg_advisory_xact_lock(hashtext('egyfox.assign'));

  select c.client_id, cl.rep_id into v_client, v_sticky
    from public.conversations c join public.clients cl on cl.id = c.client_id
   where c.id = p_conv;

  -- Returning client: same rep as before while their account is active.
  if v_sticky is not null and exists (select 1 from public.profiles where id = v_sticky and is_active) then
    v_rep := v_sticky;
  else
    select p.id into v_rep
      from public.profiles p
     where p.role = 'rep' and p.is_active
       and ((p.is_online and p.last_seen_at > now() - interval '3 minutes') or p.receive_when_active)
     order by (select count(*) from public.conversations c2
                where c2.assigned_rep_id = p.id and c2.status = 'open'),
              p.last_assigned_at nulls first,
              p.created_at
     limit 1;
  end if;

  if v_rep is null then
    return null;  -- nobody eligible: stays in the waiting queue
  end if;

  update public.conversations set assigned_rep_id = v_rep where id = p_conv;
  update public.clients set rep_id = v_rep where id = v_client;
  update public.profiles set last_assigned_at = now() where id = v_rep;
  return v_rep;
end;
$$;

create function private.assign_waiting()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform pg_advisory_xact_lock(hashtext('egyfox.assign'));
  for r in
    select id from public.conversations
     where status = 'open' and assigned_rep_id is null
     order by last_message_at
  loop
    exit when private.assign_conversation(r.id) is null;
  end loop;
end;
$$;

-- Entry point for every incoming message (simulator now, platform webhooks in step 5).
create function private.ingest_inbound(
  p_platform public.platform,
  p_external_id text,
  p_name text,
  p_body text,
  p_platform_message_id text default null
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
begin
  perform pg_advisory_xact_lock(hashtext('egyfox.assign'));

  insert into public.clients (platform, external_id, name)
  values (p_platform, p_external_id, coalesce(trim(p_name), ''))
  on conflict (platform, external_id)
    do update set name = case when public.clients.name = '' then excluded.name else public.clients.name end
  returning id into v_client;

  insert into public.conversations (client_id) values (v_client)
  on conflict (client_id) do nothing;

  select id, status, assigned_rep_id into v_conv, v_status, v_rep
    from public.conversations where client_id = v_client;

  insert into public.messages (conversation_id, direction, body, platform_message_id)
  values (v_conv, 'in', p_body, p_platform_message_id)
  on conflict (conversation_id, platform_message_id) do nothing
  returning id into v_msg;
  if v_msg is null then
    return v_conv;  -- webhook retry of a message we already have
  end if;

  update public.conversations
     set status = 'open',
         unread_count = unread_count + 1,
         last_message_at = now(),
         last_inbound_at = now(),
         last_message_preview = left(p_body, 140)
   where id = v_conv;

  -- New chat, or a closed chat the client just reopened: (re)assign. Open + assigned stays put.
  if v_rep is null or v_status = 'closed' then
    perform private.assign_conversation(v_conv);
  end if;
  return v_conv;
end;
$$;

-- Rep availability changes: requeue on deactivation, hand out waiting chats when someone becomes eligible.
create function private.on_profile_availability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.is_active and not new.is_active then
    update public.conversations set assigned_rep_id = null
     where assigned_rep_id = new.id and status = 'open';
  end if;
  if new.is_active and (new.is_online or new.receive_when_active) or (old.is_active and not new.is_active) then
    perform private.assign_waiting();
  end if;
  return null;
end;
$$;

create trigger profiles_availability
  after update of is_active, is_online, receive_when_active on public.profiles
  for each row execute function private.on_profile_availability();

revoke all on function private.assign_conversation(uuid), private.assign_waiting(),
  private.ingest_inbound(public.platform, text, text, text, text), private.on_profile_availability()
  from public, anon, authenticated;

-- ── API: what reps and the owner can do ─────────────────────────────────────
create function private.can_act_on(p_conv uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_user() and (
    private.is_owner()
    or exists (select 1 from public.conversations where id = p_conv and assigned_rep_id = (select auth.uid()))
  );
$$;
revoke all on function private.can_act_on(uuid) from public, anon, authenticated;

-- Reply. Meta (FB/IG) and WhatsApp only allow free-form replies within 24h of the client's last message.
create function public.send_message(p_conv uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_last timestamptz;
begin
  if not private.can_act_on(p_conv) then raise exception 'forbidden' using errcode = '42501'; end if;
  if coalesce(trim(p_body), '') = '' then raise exception 'empty_message'; end if;
  select last_inbound_at into v_last from public.conversations where id = p_conv;
  if v_last is null or v_last < now() - interval '24 hours' then
    raise exception 'outside_24h_window';
  end if;

  insert into public.messages (conversation_id, direction, body, sender_id, delivery)
  values (p_conv, 'out', trim(p_body), (select auth.uid()), 'pending')  -- 'pending' until step 5 sends it
  returning id into v_id;

  update public.conversations
     set last_message_at = now(), last_message_preview = left(trim(p_body), 140), unread_count = 0
   where id = p_conv;
  return v_id;
end;
$$;

create function public.mark_read(p_conv uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.conversations set unread_count = 0
   where id = p_conv and assigned_rep_id = (select auth.uid()) and private.is_active_user();
$$;

create function public.set_conversation_status(p_conv uuid, p_status public.conversation_status)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.can_act_on(p_conv) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.conversations set status = p_status where id = p_conv;
end;
$$;

-- Owner: give a chat to a specific person (rep or owner), or p_rep = null to send it back to auto-assignment.
create function public.reassign_conversation(p_conv uuid, p_rep uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (private.is_active_user() and private.is_owner()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('egyfox.assign'));
  if p_rep is not null and not exists (select 1 from public.profiles where id = p_rep and is_active) then
    raise exception 'rep_not_active';
  end if;

  update public.conversations set assigned_rep_id = p_rep where id = p_conv;
  update public.clients set rep_id = p_rep
   where id = (select client_id from public.conversations where id = p_conv);
  if p_rep is null then
    perform private.assign_conversation(p_conv);
  end if;
end;
$$;

-- Owner-only test tool: pretend a client sent a message (until real platforms are connected in step 5).
create function public.simulate_inbound(p_platform public.platform, p_external_id text, p_name text, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (private.is_active_user() and private.is_owner()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if coalesce(trim(p_body), '') = '' or coalesce(trim(p_external_id), '') = '' then
    raise exception 'invalid_input';
  end if;
  return private.ingest_inbound(p_platform, trim(p_external_id), p_name, trim(p_body), null);
end;
$$;

revoke all on function public.send_message(uuid, text), public.mark_read(uuid),
  public.set_conversation_status(uuid, public.conversation_status),
  public.reassign_conversation(uuid, uuid),
  public.simulate_inbound(public.platform, text, text, text)
  from public, anon;
grant execute on function public.send_message(uuid, text), public.mark_read(uuid),
  public.set_conversation_status(uuid, public.conversation_status),
  public.reassign_conversation(uuid, uuid),
  public.simulate_inbound(public.platform, text, text, text)
  to authenticated;

-- set_presence also re-runs assignment (via the profiles trigger), so the 60s heartbeat
-- doubles as a sweep that hands out any waiting chats.

-- ── Realtime: inbox updates live ────────────────────────────────────────────
alter publication supabase_realtime add table public.conversations, public.messages;
