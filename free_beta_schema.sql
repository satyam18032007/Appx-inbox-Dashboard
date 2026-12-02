alter table public.users add column if not exists beta_ends_at timestamptz;
alter table public.users alter column beta_ends_at set default (now() + interval '360 hours');

create unique index if not exists users_connected_phone_unique
  on public.users (phone_number_id) where phone_number_id is not null and phone_number_id <> '';

create table if not exists public.beta_feedback (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

alter table public.beta_feedback enable row level security;
revoke all on public.beta_feedback from anon, authenticated;
grant insert, select on public.beta_feedback to service_role;
grant usage on sequence public.beta_feedback_id_seq to service_role;
