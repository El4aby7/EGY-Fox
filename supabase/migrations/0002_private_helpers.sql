-- Move RLS helper functions out of the exposed `public` schema so they are not
-- callable as /rest/v1/rpc/*. Policies reference functions by OID, so they keep working.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

alter function public.is_active_user() set schema private;
alter function public.is_owner() set schema private;
