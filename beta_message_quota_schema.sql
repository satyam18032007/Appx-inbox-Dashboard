alter table public.users
  add column if not exists beta_message_limit integer,
  add column if not exists beta_messages_used integer not null default 0,
  add column if not exists beta_messages_pending integer not null default 0;

update public.users u
set beta_message_limit = 500,
    beta_messages_used = (select count(distinct m.wa_message_id) from public.messages m
      where m.user_id = u.id and m.direction = 'outgoing' and m.wa_message_id <> '')
where u.beta_ends_at is not null and u.beta_message_limit is null;

create table if not exists public.appx_beta_send_slots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade
);
create index if not exists appx_beta_send_slots_user_idx on public.appx_beta_send_slots(user_id);
alter table public.appx_beta_send_slots enable row level security;
revoke all on public.appx_beta_send_slots from anon, authenticated;
grant select, insert, update, delete on public.appx_beta_send_slots to service_role;

create or replace function public.appx_reserve_beta_send(p_user uuid)
returns uuid language sql security invoker set search_path = '' as $$
  with reserved as (
    update public.users
    set beta_messages_pending = beta_messages_pending + 1
    where id = p_user and beta_messages_used + beta_messages_pending < beta_message_limit
    returning id
  )
  insert into public.appx_beta_send_slots(user_id) select id from reserved returning id;
$$;

create or replace function public.appx_settle_beta_send(p_user uuid, p_slot uuid, p_accepted boolean)
returns void language sql security invoker set search_path = '' as $$
  with settled as (
    delete from public.appx_beta_send_slots
    where user_id = p_user and id = p_slot
    returning user_id
  )
  update public.users u
  set beta_messages_pending = beta_messages_pending - 1,
      beta_messages_used = beta_messages_used + case when p_accepted then 1 else 0 end
  from settled s where u.id = s.user_id;
$$;

revoke all on function public.appx_reserve_beta_send(uuid), public.appx_settle_beta_send(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.appx_reserve_beta_send(uuid), public.appx_settle_beta_send(uuid,uuid,boolean) to service_role;
