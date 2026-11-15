-- Dashboard logins managed from the /admin page. Run once in the Supabase SQL editor.
-- The main admin is NOT stored here: it comes from ADMIN_USERNAME / ADMIN_PASSWORD env vars.
create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  password_hash text not null,
  active boolean not null default true,
  session_version integer not null default 1,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

-- Only the server (service role key) may touch this table; no public access.
alter table public.app_users enable row level security;
