alter table public.users add column if not exists ai_business_profile jsonb;

create table if not exists public.ai_asset_deliveries (
  lead_id bigint not null references public.leads(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  category text not null,
  primary key (lead_id, category)
);

alter table public.ai_asset_deliveries enable row level security;
revoke all on public.ai_asset_deliveries from anon, authenticated;
grant select, insert, delete on public.ai_asset_deliveries to service_role;
