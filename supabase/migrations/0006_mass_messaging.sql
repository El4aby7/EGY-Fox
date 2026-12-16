-- Step 4: mass messaging that follows platform rules.
--
-- One message to many chats. Per chat:
--   * inside the 24h window (client wrote in the last 24h)      → free-form message
--   * WhatsApp outside the window + an approved template chosen → the template
--   * WhatsApp outside the window, no template                  → skipped (needs template)
--   * Facebook / Instagram / TikTok outside the window          → skipped (window closed)
--   * not your chat (reps)                                      → skipped (not allowed)
-- Every send is recorded with a per-recipient outcome so the sender sees who was skipped and why.
-- Messages stay 'pending' until step 5 delivers them through the platform APIs.

-- ── WhatsApp templates (approved in Meta Business Manager; step 5 syncs them) ─
create table public.whatsapp_templates (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique check (name ~ '^[a-z0-9_]+$'),  -- Meta template name
  language    text not null default 'ar' check (language ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  body        text not null check (length(trim(body)) > 0),        -- {{1}} = client name
  is_approved boolean not null default false,
  created_at  timestamptz not null default now()
);

alter table public.whatsapp_templates enable row level security;
create policy "active users read templates" on public.whatsapp_templates for select to authenticated
  using ((select private.is_active_user()));
create policy "owner manages templates" on public.whatsapp_templates for all to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));
revoke all on public.whatsapp_templates from anon;

-- ── Broadcast log ───────────────────────────────────────────────────────────
create table public.broadcasts (
  id          uuid primary key default gen_random_uuid(),
  created_by  uuid references public.profiles (id) on delete set null,
  body        text not null,
  template_id uuid references public.whatsapp_templates (id) on delete set null,
  sent_count  integer not null default 0,
  skipped_count integer not null default 0,
  created_at  timestamptz not null default now()
);

create table public.broadcast_recipients (
  broadcast_id    uuid not null references public.broadcasts (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  outcome         text not null check (outcome in
                    ('sent', 'sent_template', 'skipped_window', 'skipped_needs_template', 'skipped_not_allowed')),
  message_id      uuid references public.messages (id) on delete set null,
  primary key (broadcast_id, conversation_id)
);

alter table public.broadcasts enable row level security;
alter table public.broadcast_recipients enable row level security;
create policy "own or all (owner) broadcasts" on public.broadcasts for select to authenticated
  using ((select private.is_active_user()) and ((select private.is_owner()) or created_by = (select auth.uid())));
create policy "recipients of visible broadcasts" on public.broadcast_recipients for select to authenticated
  using (exists (select 1 from public.broadcasts b where b.id = broadcast_id));
revoke all on public.broadcasts, public.broadcast_recipients from anon;
revoke insert, update, delete on public.broadcasts, public.broadcast_recipients from authenticated;

alter table public.messages
  add column broadcast_id uuid references public.broadcasts (id) on delete set null,
  add column template_id  uuid references public.whatsapp_templates (id) on delete set null;

-- ── Send ────────────────────────────────────────────────────────────────────
create function public.send_broadcast(p_convs uuid[], p_body text, p_template uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bc       uuid;
  v_tpl      public.whatsapp_templates;
  v_conv     uuid;
  v_platform public.platform;
  v_name     text;
  v_last     timestamptz;
  v_outcome  text;
  v_text     text;
  v_msg      uuid;
  v_sent     integer := 0;
  v_skipped  integer := 0;
begin
  if not private.is_active_user() then raise exception 'forbidden' using errcode = '42501'; end if;
  if coalesce(trim(p_body), '') = '' then raise exception 'empty_message'; end if;
  if coalesce(array_length(p_convs, 1), 0) = 0 then raise exception 'no_recipients'; end if;
  if array_length(p_convs, 1) > 500 then raise exception 'too_many_recipients'; end if;
  if p_template is not null then
    select * into v_tpl from public.whatsapp_templates where id = p_template and is_approved;
    if not found then raise exception 'template_not_approved'; end if;
  end if;

  insert into public.broadcasts (created_by, body, template_id)
  values ((select auth.uid()), trim(p_body), p_template)
  returning id into v_bc;

  foreach v_conv in array (select array_agg(distinct x) from unnest(p_convs) x) loop
    v_msg := null;
    v_text := null;
    select cl.platform, cl.name, c.last_inbound_at into v_platform, v_name, v_last
      from public.conversations c join public.clients cl on cl.id = c.client_id
     where c.id = v_conv;

    if not found or not private.can_act_on(v_conv) then
      v_outcome := 'skipped_not_allowed';
    elsif v_last is not null and v_last > now() - interval '24 hours' then
      v_outcome := 'sent';
      v_text := trim(p_body);
    elsif v_platform = 'whatsapp' and p_template is not null then
      v_outcome := 'sent_template';
      v_text := replace(v_tpl.body, '{{1}}', coalesce(nullif(v_name, ''), ''));
    elsif v_platform = 'whatsapp' then
      v_outcome := 'skipped_needs_template';
    else
      v_outcome := 'skipped_window';
    end if;

    if v_text is not null then
      insert into public.messages (conversation_id, direction, body, sender_id, delivery, broadcast_id, template_id)
      values (v_conv, 'out', v_text, (select auth.uid()), 'pending', v_bc,
              case when v_outcome = 'sent_template' then p_template end)
      returning id into v_msg;
      update public.conversations
         set last_message_at = now(), last_message_preview = left(v_text, 140)
       where id = v_conv;
      v_sent := v_sent + 1;
    else
      v_skipped := v_skipped + 1;
    end if;

    -- Unknown ids (not a real conversation) aren't logged: nothing to report against.
    if v_outcome <> 'skipped_not_allowed' or exists (select 1 from public.conversations where id = v_conv) then
      insert into public.broadcast_recipients (broadcast_id, conversation_id, outcome, message_id)
      values (v_bc, v_conv, v_outcome, v_msg);
    end if;
  end loop;

  update public.broadcasts set sent_count = v_sent, skipped_count = v_skipped where id = v_bc;
  return v_bc;
end;
$$;

revoke all on function public.send_broadcast(uuid[], text, uuid) from public, anon;
grant execute on function public.send_broadcast(uuid[], text, uuid) to authenticated;
