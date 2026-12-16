-- 0010: Arabic names for categories, an editable "Interested in" list, WhatsApp templates
-- from inside a chat, and phone numbers stored in one checked format.

-- ── Categories: an Arabic name next to the English one ─────────────────────
-- `name` stays the English name (or the only name given). The UI shows name_ar in Arabic.
alter table public.categories add column name_ar text not null default '';

-- Natural Arabic for the starting categories (not word-for-word).
update public.categories set name_ar = v.ar
  from (values ('Hot lead', 'عميل جاد'),
               ('Interested', 'مهتم'),
               ('Showroom visit', 'حجز زيارة للمعرض'),
               ('Needs follow-up', 'بانتظار المتابعة'),
               ('Not interested', 'لا يرغب حالياً')) as v(en, ar)
 where public.categories.name = v.en;

-- ── "Interested in": a list everyone can add to ────────────────────────────
-- The owner manages everything; a rep can rename or delete only the options they added.
create table public.interests (
  id          text primary key default gen_random_uuid()::text,
  name        text not null check (length(trim(name)) > 0),  -- English (or the only name given)
  name_ar     text not null default '',
  sort_order  int not null default 0,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);
alter table public.interests enable row level security;

create policy "active users read interests" on public.interests for select to authenticated
  using ((select private.is_active_user()));
create policy "active users add interests" on public.interests for insert to authenticated
  with check ((select private.is_active_user()) and created_by = (select auth.uid()));
create policy "owner or creator updates interests" on public.interests for update to authenticated
  using ((select private.is_active_user()) and ((select private.is_owner()) or created_by = (select auth.uid())))
  with check ((select private.is_owner()) or created_by = (select auth.uid()));
create policy "owner or creator deletes interests" on public.interests for delete to authenticated
  using ((select private.is_active_user()) and ((select private.is_owner()) or created_by = (select auth.uid())));
revoke all on public.interests from anon;
grant select, insert, update, delete on public.interests to authenticated;

-- The old fixed options keep their ids, so clients' saved interests stay valid.
insert into public.interests (id, name, name_ar, sort_order) values
  ('cornices', 'Cornices', 'كرانيش', 1),
  ('3d_tiles', '3D tiles', 'بلاط 3D', 2),
  ('panels',   'Panels',   'بانوهات', 3),
  ('other',    'Other',    'أخرى', 4);

alter table public.clients drop constraint clients_interests_check;

-- Deleting an option removes it from every client that had it.
create function private.interest_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.clients set interests = array_remove(interests, old.id) where old.id = any (interests);
  return old;
end;
$$;
create trigger interests_cleanup after delete on public.interests
  for each row execute function private.interest_deleted();

alter publication supabase_realtime add table public.interests;

-- ── WhatsApp template from inside a chat (after the 24-hour window) ────────
create function public.send_template(p_conv uuid, p_template uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tpl      public.whatsapp_templates;
  v_platform public.platform;
  v_name     text;
  v_text     text;
  v_id       uuid;
begin
  if not private.can_act_on(p_conv) then raise exception 'forbidden' using errcode = '42501'; end if;
  select cl.platform, cl.name into v_platform, v_name
    from public.conversations c join public.clients cl on cl.id = c.client_id
   where c.id = p_conv;
  if v_platform is distinct from 'whatsapp' then raise exception 'templates_whatsapp_only'; end if;
  select * into v_tpl from public.whatsapp_templates where id = p_template and is_approved;
  if not found then raise exception 'template_not_approved'; end if;

  v_text := replace(v_tpl.body, '{{1}}', coalesce(nullif(v_name, ''), ''));
  insert into public.messages (conversation_id, direction, body, sender_id, delivery, template_id)
  values (p_conv, 'out', v_text, (select auth.uid()), 'pending', p_template)
  returning id into v_id;

  update public.conversations
     set last_message_at = now(), last_message_preview = left(v_text, 140), unread_count = 0
   where id = p_conv;
  return v_id;
end;
$$;
revoke all on function public.send_template(uuid, uuid) from public, anon;
grant execute on function public.send_template(uuid, uuid) to authenticated;

-- ── Phone numbers: international format (+20…) or empty ────────────────────
-- The app turns 010…, 0020…, Arabic digits, spaces and dashes into +20… before saving.
alter table public.clients
  add constraint clients_phone_format check (phone = '' or phone ~ '^\+[1-9][0-9]{7,14}$');
