-- One-time codes to sign in another device (e.g. an iPhone home-screen app, whose
-- cookies are separate from Safari) from a browser where the owner is already signed in.
-- Only the service role touches this table: RLS on, no policies.
create table public.login_handoffs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.login_handoffs enable row level security;
