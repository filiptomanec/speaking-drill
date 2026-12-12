-- Speaking Drill: initial schema
-- Single-user app. Access is limited to emails listed in public.allowed_users
-- (rows are inserted manually, never from the repo).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Allowlist
-- ---------------------------------------------------------------------------
create table public.allowed_users (
  email text primary key,
  user_id uuid unique references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.allowed_users enable row level security;
-- No policies: only the service role can read/write.

create or replace function public.is_allowed_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.allowed_users a
    where a.user_id = (select auth.uid())
  );
$$;

-- Block sign-ups for anyone not on the allowlist and remember the user id.
create or replace function public.enforce_allowlist()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.allowed_users a where lower(a.email) = lower(new.email)
  ) then
    raise exception 'Sign-ups are restricted';
  end if;
  return new;
end;
$$;

create or replace function public.link_allowed_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.allowed_users
     set user_id = new.id
   where lower(email) = lower(new.email);
  return new;
end;
$$;

create trigger enforce_allowlist_before_insert
  before insert on auth.users
  for each row execute function public.enforce_allowlist();

create trigger link_allowed_user_after_insert
  after insert on auth.users
  for each row execute function public.link_allowed_user();

-- ---------------------------------------------------------------------------
-- Content
-- ---------------------------------------------------------------------------
create table public.items (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('quick_answer', 'translation')),
  prompt text not null,              -- EN question (quick_answer) or CZ sentence (translation)
  context text not null default '',  -- who you talk to / what is going on (CZ)
  situation text not null,           -- standup, code_review, interview, ...
  communicative_function text not null, -- explain, ask, refuse, ...
  grammar_target text not null default '',
  level smallint not null check (level between 1 and 5),
  meaning_units jsonb not null default '[]'::jsonb,  -- [{type, value}]
  reference_answers jsonb not null default '[]'::jsonb, -- 2–3 examples, not a key
  target_phrase text not null default '',
  tags text[] not null default '{}',
  source text not null default 'generated', -- generated | seed
  generator_model text,
  generator_prompt_version text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index items_mode_level_idx on public.items (mode, level) where active;
alter table public.items enable row level security;
create policy "items readable by allowed user" on public.items
  for select to authenticated using ((select public.is_allowed_user()));

-- ---------------------------------------------------------------------------
-- Sessions & attempts
-- ---------------------------------------------------------------------------
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  mode text not null check (mode in ('quick_answer', 'translation')),
  input_mode text not null check (input_mode in ('voice', 'text')),
  planned_minutes smallint not null check (planned_minutes in (5, 10, 20, 30)),
  kind text not null default 'practice' check (kind in ('practice', 'checkpoint')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  summary jsonb
);
create index sessions_user_idx on public.sessions (user_id, started_at desc);
alter table public.sessions enable row level security;
create policy "own sessions" on public.sessions
  for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_allowed_user()))
  with check (user_id = (select auth.uid()) and (select public.is_allowed_user()));

create table public.attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  item_id uuid not null references public.items (id) on delete cascade,
  mode text not null check (mode in ('quick_answer', 'translation')),
  input_mode text not null check (input_mode in ('voice', 'text')),
  is_new_item boolean not null,      -- first ever attempt on this item
  response_text text not null default '',
  -- raw timing data (kept so thresholds can be changed later)
  transcript_words jsonb,            -- Deepgram words [{word,start,end,confidence,punctuated_word}]
  recording_offset_ms integer,       -- ms between latency anchor and recording start
  typing jsonb,                      -- {firstKeyMs, totalMs, keystrokes, pasteBlocked}
  -- derived metrics
  first_word_latency_ms integer,
  total_time_ms integer,
  speech_duration_ms integer,
  words_per_minute numeric(6, 1),
  ms_per_reference_word integer,
  pause_count integer,
  long_pause_ms integer,
  filler_count integer,
  metrics jsonb,
  -- grading
  meaning text check (meaning in ('full', 'minor_shift', 'partial', 'wrong', 'no_answer')),
  passed boolean,
  on_time boolean,
  grade jsonb,                       -- parsed structured output
  grader_raw jsonb,                  -- raw API response
  grader_model text,
  grader_prompt_version text,
  grading_error text,
  -- follow-up
  repeat_text text,
  repeat_passed boolean,
  repeat_similarity numeric(4, 3),
  excluded boolean not null default false,
  excluded_reason text,
  disputed boolean not null default false,
  checkpoint_id uuid,
  created_at timestamptz not null default now()
);
create index attempts_user_created_idx on public.attempts (user_id, created_at desc);
create index attempts_item_idx on public.attempts (user_id, item_id);
create index attempts_session_idx on public.attempts (session_id);
alter table public.attempts enable row level security;
create policy "own attempts" on public.attempts
  for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_allowed_user()))
  with check (user_id = (select auth.uid()) and (select public.is_allowed_user()));

-- Queue of items that were not mastered yet.
create table public.item_progress (
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id uuid not null references public.items (id) on delete cascade,
  times_seen integer not null default 0,
  times_passed integer not null default 0,
  consecutive_passes integer not null default 0,
  last_passed boolean,
  last_seen_at timestamptz,
  due_at timestamptz,               -- null = not in the review queue
  primary key (user_id, item_id)
);
create index item_progress_due_idx on public.item_progress (user_id, due_at) where due_at is not null;
alter table public.item_progress enable row level security;
create policy "own progress" on public.item_progress
  for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_allowed_user()))
  with check (user_id = (select auth.uid()) and (select public.is_allowed_user()));

-- Second opinions requested with "Nesouhlasím".
create table public.disputes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  attempt_id uuid not null references public.attempts (id) on delete cascade,
  original_grade jsonb,
  second_grade jsonb,
  second_raw jsonb,
  second_model text,
  second_prompt_version text,
  original_passed boolean,
  second_passed boolean,
  created_at timestamptz not null default now()
);
create index disputes_user_idx on public.disputes (user_id, created_at desc);
alter table public.disputes enable row level security;
create policy "own disputes" on public.disputes
  for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_allowed_user()))
  with check (user_id = (select auth.uid()) and (select public.is_allowed_user()));

-- Prepared for the monthly checkpoint test (not used in v1 UI).
create table public.checkpoints (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_ids uuid[] not null,
  session_id uuid references public.sessions (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.checkpoints enable row level security;
create policy "own checkpoints" on public.checkpoints
  for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_allowed_user()))
  with check (user_id = (select auth.uid()) and (select public.is_allowed_user()));
alter table public.attempts
  add constraint attempts_checkpoint_fk foreign key (checkpoint_id)
  references public.checkpoints (id) on delete set null;

-- Keep-alive table touched by the daily cron.
create table public.heartbeat (
  id smallint primary key default 1 check (id = 1),
  last_ping timestamptz not null default now()
);
insert into public.heartbeat (id) values (1);
alter table public.heartbeat enable row level security;
