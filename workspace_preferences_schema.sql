alter table public.users
  add column if not exists workspace_preferences jsonb not null default '{}'::jsonb;
