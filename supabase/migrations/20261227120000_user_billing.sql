-- Per-user billing: which paid storage plan a user has. Written only by the
-- Stripe webhook (service role); the free 1 GiB allowance needs no row.
create table if not exists public.user_billing (
  user_id uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id text,
  subscription_status text not null default 'inactive',
  storage_quota_bytes bigint,
  updated_at timestamptz not null default now()
);

alter table public.user_billing enable row level security;

-- Users can read their own billing state (for the storage/paywall UI).
do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'user_billing' and policyname = 'user_billing_select_own'
  ) then
    create policy user_billing_select_own on public.user_billing
      for select using (auth.uid() = user_id);
  end if;
end $$;

comment on table public.user_billing is
  'Paid storage plan per user. Written by the Stripe webhook; free tier = 1 GiB and has no row.';
