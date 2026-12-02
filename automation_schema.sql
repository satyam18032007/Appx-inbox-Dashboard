create table if not exists public.appx_workflows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  draft jsonb not null,
  revision uuid not null default gen_random_uuid(),
  approved jsonb,
  approved_revision uuid,
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  check ((approved is null) = (approved_revision is null)),
  check (not enabled or approved is not null)
);
create index if not exists appx_workflows_workspace_idx on public.appx_workflows (user_id, created_at);

create table if not exists public.appx_workflow_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  workflow_id uuid not null references public.appx_workflows(id) on delete cascade,
  approved_revision uuid not null,
  incoming_id text not null,
  workflow_name text not null,
  status text not null check (status in ('running', 'completed', 'failed')),
  completed_actions smallint not null default 0,
  detail text,
  created_at timestamptz not null default now(),
  unique (user_id, incoming_id)
);
create index if not exists appx_workflow_runs_workspace_idx on public.appx_workflow_runs (user_id, created_at desc);

alter table public.appx_workflows enable row level security;
alter table public.appx_workflow_runs enable row level security;
revoke all on public.appx_workflows, public.appx_workflow_runs from anon, authenticated;
grant select, insert, update on public.appx_workflows, public.appx_workflow_runs to service_role;
