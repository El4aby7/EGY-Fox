-- Step 3: client profiles, categories on clients, possible-duplicate queue.
--
-- * Profile fields live on public.clients; the client's rep (or the owner) edits them directly
--   (RLS + column grants), so nobody has to reread the chat.
-- * Possible duplicate = another client with exactly the same name (case/space-insensitive).
--   Flagged automatically on a new client or a rename; the owner resolves it:
--   "not a duplicate" (dismiss) or "same person" (hand the chat to the existing client's rep
--   and fill empty profile fields from the existing profile).

create type public.customer_type as enum ('individual', 'contractor', 'designer', 'shop', 'other');

alter table public.clients
  add column phone            text not null default '',
  add column city             text not null default '',
  add column customer_type    public.customer_type,
  add column interests        text[] not null default '{}'
    check (interests <@ array['cornices', '3d_tiles', 'panels', 'other']),
  add column notes            text not null default '',
  add column updated_at       timestamptz,
  add column updated_by       uuid references public.profiles (id) on delete set null,
  add column duplicate_of     uuid references public.clients (id) on delete set null,
  add column duplicate_status text check (duplicate_status in ('pending', 'dismissed', 'confirmed'));

create index clients_name_norm_idx on public.clients (lower(trim(name)));
create index clients_category_idx on public.clients (category_id);
create index clients_dup_pending_idx on public.clients (duplicate_status) where duplicate_status = 'pending';

-- ── Editing: the client's rep or the owner, profile columns only ───────────
create policy "rep or owner updates client" on public.clients for update to authenticated
  using ((select private.is_active_user()) and ((select private.is_owner()) or rep_id = (select auth.uid())))
  with check ((select private.is_active_user()) and ((select private.is_owner()) or rep_id = (select auth.uid())));

grant update (name, phone, city, customer_type, interests, notes, category_id) on public.clients to authenticated;

-- ── Triggers: who/when stamp + duplicate detection ──────────────────────────
create function private.clients_before_write()
returns trigger
language plpgsql
security definer  -- must see every client to find duplicates, whatever the caller's RLS
set search_path = ''
as $$
declare
  v_match uuid;
begin
  -- Stamp only real profile edits (not assignment or message bookkeeping).
  if tg_op = 'UPDATE' and (new.name, new.phone, new.city, new.customer_type, new.interests, new.notes, new.category_id)
     is distinct from (old.name, old.phone, old.city, old.customer_type, old.interests, old.notes, old.category_id) then
    new.updated_at := now();
    new.updated_by := coalesce((select auth.uid()), old.updated_by);
  end if;

  if trim(new.name) <> ''
     and (tg_op = 'INSERT' or lower(trim(new.name)) is distinct from lower(trim(old.name))) then
    select c.id into v_match
      from public.clients c
     where lower(trim(c.name)) = lower(trim(new.name)) and c.id <> new.id
     order by c.created_at
     limit 1;
    if v_match is not null then
      new.duplicate_of := v_match;
      new.duplicate_status := 'pending';
    elsif new.duplicate_status = 'pending' then  -- renamed away from the match
      new.duplicate_of := null;
      new.duplicate_status := null;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.clients_before_write() from public, anon, authenticated;

create trigger clients_before_write
  before insert or update on public.clients
  for each row execute function private.clients_before_write();

-- ── Owner resolves a possible duplicate ─────────────────────────────────────
create function public.resolve_duplicate(p_client uuid, p_same boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dup  public.clients;
  v_orig public.clients;
begin
  if not (private.is_active_user() and private.is_owner()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_dup from public.clients where id = p_client and duplicate_status = 'pending';
  if not found then raise exception 'not_pending'; end if;

  if not p_same then
    update public.clients set duplicate_status = 'dismissed' where id = p_client;
    return;
  end if;

  select * into v_orig from public.clients where id = v_dup.duplicate_of;
  update public.clients
     set duplicate_status = 'confirmed',
         phone         = case when phone = '' then v_orig.phone else phone end,
         city          = case when city = '' then v_orig.city else city end,
         customer_type = coalesce(customer_type, v_orig.customer_type),
         interests     = case when interests = '{}' then v_orig.interests else interests end,
         notes         = case when notes = '' then v_orig.notes else notes end,
         category_id   = coalesce(category_id, v_orig.category_id)
   where id = p_client;

  -- Same person → same rep, if that rep is still active.
  if v_orig.rep_id is not null and exists (select 1 from public.profiles where id = v_orig.rep_id and is_active) then
    perform public.reassign_conversation(
      (select id from public.conversations where client_id = p_client), v_orig.rep_id);
  end if;
end;
$$;

revoke all on function public.resolve_duplicate(uuid, boolean) from public, anon;
grant execute on function public.resolve_duplicate(uuid, boolean) to authenticated;

-- Profile edits show up live in the inbox / clients list.
alter publication supabase_realtime add table public.clients;
