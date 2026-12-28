-- Helper used by RLS policies that allow admins to act on other users' rows.
-- `20261114180000_add_feeds_user_policies.sql` references it, but no earlier
-- migration created it, which blocked `supabase db push` on production.
create or replace function public.is_admin(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = uid and p.user_type in ('admin', 'root')
  );
$$;

revoke all on function public.is_admin(uuid) from public, anon;
grant execute on function public.is_admin(uuid) to authenticated, service_role;

comment on function public.is_admin(uuid) is
  'True when the profile is an admin/root user; used by RLS policies.';
