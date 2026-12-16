-- TikTok comments (on EGY Fox's videos and ads) use the same comment leads as Facebook / Instagram.
-- TikTok has no "private reply to a comment": only public replies are allowed there.
-- Fetching them from TikTok's API is connected once EGY Fox has API access (see docs/PLATFORM_SETUP.md).

create or replace function public.ingest_comment_service(
  p_platform public.platform, p_external_id text, p_name text, p_body text,
  p_comment_id text, p_post_id text, p_post_url text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_platform not in ('facebook', 'instagram', 'tiktok') then raise exception 'invalid_platform'; end if;
  return private.ingest_inbound(p_platform, p_external_id, p_name, p_body, p_comment_id, 'comment', p_post_id, p_post_url);
end;
$$;

create or replace function public.simulate_comment(p_platform public.platform, p_external_id text, p_name text, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (private.is_active_user() and private.is_owner()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_platform not in ('facebook', 'instagram', 'tiktok') then raise exception 'invalid_platform'; end if;
  if coalesce(trim(p_body), '') = '' or coalesce(trim(p_external_id), '') = '' then
    raise exception 'invalid_input';
  end if;
  return private.ingest_inbound(p_platform, trim(p_external_id), p_name, trim(p_body),
    'sim-c-' || gen_random_uuid(), 'comment', null, null);
end;
$$;

create or replace function public.reply_comment(p_comment uuid, p_body text, p_private boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conv     uuid;
  v_kind     text;
  v_created  timestamptz;
  v_platform public.platform;
  v_id       uuid;
begin
  select m.conversation_id, m.kind, m.created_at, cl.platform into v_conv, v_kind, v_created, v_platform
    from public.messages m
    join public.conversations cv on cv.id = m.conversation_id
    join public.clients cl on cl.id = cv.client_id
   where m.id = p_comment;
  if v_conv is null or v_kind <> 'comment' or not private.can_act_on(v_conv) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if coalesce(trim(p_body), '') = '' then raise exception 'empty_message'; end if;
  if p_private then
    if v_platform = 'tiktok' then raise exception 'private_reply_unsupported'; end if;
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
