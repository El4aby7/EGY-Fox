-- EGY Fox CRM — step 1: users, roles, rep availability, client categories.
-- Security model:
--   * Every table has RLS. Nothing is readable unless the caller is an ACTIVE profile.
--   * Roles live in public.profiles and can only be changed by the owner / service role.
--   * Self sign-ups (if ever enabled) land as inactive reps with no access.

-- ── Roles & profiles ────────────────────────────────────────────────────────
create type public.user_role as enum ('owner', 'rep');

create table public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  email               text,
  full_name           text not null default '',
  role                public.user_role not null default 'rep',
  is_active           boolean not null default false,
  is_online           boolean not null default false,
  -- Owner override: this rep receives chats whenever active, even when offline.
  receive_when_active boolean not null default false,
  last_seen_at        timestamptz,
  created_at          timestamptz not null default now()
);

comment on column public.profiles.receive_when_active is
  'Owner-set: rep is eligible for auto-assignment while active even if not online.';

-- New auth user → profile. Role/active only come from app_metadata, which only the
-- service role can set; a public sign-up gets an inactive rep profile with no access.
-- Note: GoTrue's admin createUser writes app_metadata AFTER the insert, so reps created
-- by the admin-users function start inactive here and that function activates them.
-- The app_metadata path is used by the SQL owner bootstrap (README).
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, role, is_active, receive_when_active)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case when new.raw_app_meta_data ->> 'role' = 'owner' then 'owner'::public.user_role
         else 'rep'::public.user_role end,
    coalesce((new.raw_app_meta_data ->> 'created_by_admin')::boolean, false),
    coalesce((new.raw_app_meta_data ->> 'receive_when_active')::boolean, false)
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Trigger-only function: nobody should call it through the API.
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ── Helpers used by RLS (security definer avoids recursive policy checks) ───
create function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and is_active
  );
$$;

create function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and is_active and role = 'owner'
  );
$$;

revoke execute on function public.is_active_user() from public, anon;
revoke execute on function public.is_owner() from public, anon;
grant execute on function public.is_active_user() to authenticated;
grant execute on function public.is_owner() to authenticated;

alter table public.profiles enable row level security;

create policy "active users read profiles"
  on public.profiles for select to authenticated
  using ((select public.is_active_user()));

create policy "owner updates profiles"
  on public.profiles for update to authenticated
  using ((select public.is_owner()))
  with check ((select public.is_owner()));

-- Column-level: through the API the owner may only edit these two columns.
-- role / is_active / is_online are changed via the admin-users function or set_presence().
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (full_name, receive_when_active) on public.profiles to authenticated;

-- Reps (and the owner) report their own availability through this RPC only.
create function public.set_presence(p_online boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles
     set is_online = p_online,
         last_seen_at = now()
   where id = (select auth.uid()) and is_active;
$$;

revoke execute on function public.set_presence(boolean) from public, anon;
grant execute on function public.set_presence(boolean) to authenticated;

-- ── Client categories (owner-managed list) ──────────────────────────────────
create table public.categories (
  id          uuid primary key default gen_random_uuid(),
  name_ar     text not null check (length(trim(name_ar)) > 0),
  name_en     text not null check (length(trim(name_en)) > 0),
  color       text not null default '#B08D57' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

alter table public.categories enable row level security;

create policy "active users read categories"
  on public.categories for select to authenticated
  using ((select public.is_active_user()));

create policy "owner inserts categories"
  on public.categories for insert to authenticated
  with check ((select public.is_owner()));

create policy "owner updates categories"
  on public.categories for update to authenticated
  using ((select public.is_owner()))
  with check ((select public.is_owner()));

create policy "owner deletes categories"
  on public.categories for delete to authenticated
  using ((select public.is_owner()));

revoke all on public.categories from anon;

insert into public.categories (name_ar, name_en, color, sort_order) values
  ('عميل ساخن',      'Hot lead',        '#C0392B', 1),
  ('مهتم',           'Interested',      '#B08D57', 2),
  ('زيارة المعرض',   'Showroom visit',  '#2E7D5B', 3),
  ('يحتاج متابعة',   'Needs follow-up', '#3A6EA5', 4),
  ('غير مهتم',       'Not interested',  '#7A7A7A', 5);

-- ── Realtime: live rep status in the owner's settings / overview ────────────
alter publication supabase_realtime add table public.profiles;
