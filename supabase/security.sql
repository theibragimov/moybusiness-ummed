-- Security hardening. Run once in the Supabase SQL editor (safe to re-run).
--
-- The app only talks to Supabase from the server with the service role key, which
-- bypasses Row Level Security. So every table gets RLS switched ON with NO policies:
-- the public "anon" key (and anyone who finds it) can then read or change nothing.

-- 1) Login brute-force counters (see lib/loginLimit.ts).
create table if not exists public.login_attempts (
  key text primary key,            -- "ip:1.2.3.4" or "user:name"
  failures integer not null default 0,
  first_at timestamptz not null default now(),
  locked_until timestamptz
);
alter table public.login_attempts enable row level security;

-- 2) Lock down every app table, including ones created earlier.
alter table if exists public.app_users enable row level security;
alter table if exists public.telegram_expense_drafts enable row level security;

-- 3) Belt and braces: the public roles get no direct table access at all.
revoke all on public.login_attempts from anon, authenticated;
revoke all on public.app_users from anon, authenticated;
do $$
begin
  if to_regclass('public.telegram_expense_drafts') is not null then
    execute 'revoke all on public.telegram_expense_drafts from anon, authenticated';
  end if;
end $$;

-- 4) Check: every table in "public" should show rls_enabled = true.
select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
order by 1;
