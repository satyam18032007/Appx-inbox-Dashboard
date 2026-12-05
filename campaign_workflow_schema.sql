alter table public.messages
  add column if not exists campaign_workflow_id uuid references public.appx_workflows(id) on delete set null,
  add column if not exists campaign_workflow_closed_at timestamptz;

alter table public.leads
  add column if not exists workflow_handoff_at timestamptz;

create index if not exists idx_messages_workflow_template
  on public.messages (user_id, lead_id, created_at desc, id desc)
  where direction = 'outgoing' and wa_message_id <> '' and body like '[Template:%';
