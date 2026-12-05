alter table public.users
  add column if not exists ai_reply_language text not null default 'auto',
  add column if not exists ai_reply_limit integer not null default 0;

alter table public.leads
  add column if not exists ai_reply_turns integer not null default 0,
  add column if not exists tags text[] not null default '{}';

alter table public.messages add column if not exists ai_generated boolean not null default false;

create or replace function public.appx_reserve_ai_turn(p_user uuid, p_lead bigint, p_limit integer)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with reserved as (
    update public.leads
       set ai_reply_turns = ai_reply_turns + 1
     where user_id = p_user and id = p_lead
       and ai_paused is not true and reply_type is distinct from 'Opted out'
       and (p_limit = 0 or ai_reply_turns < p_limit)
    returning id
  )
  select exists(select 1 from reserved);
$$;

create or replace function public.appx_update_lead_tag(p_user uuid, p_lead bigint, p_tag text, p_add boolean)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with updated as (
    update public.leads
       set tags = case when not p_add then array_remove(tags, p_tag)
                       when p_tag = any(tags) then tags
                       else array_append(tags, p_tag) end
     where user_id = p_user and id = p_lead and reply_type is distinct from 'Opted out'
       and char_length(p_tag) between 1 and 40
       and (not p_add or p_tag = any(tags) or cardinality(tags) < 30)
    returning id
  )
  select exists(select 1 from updated);
$$;

revoke all on function public.appx_reserve_ai_turn(uuid,bigint,integer), public.appx_update_lead_tag(uuid,bigint,text,boolean) from public, anon, authenticated;
grant execute on function public.appx_reserve_ai_turn(uuid,bigint,integer), public.appx_update_lead_tag(uuid,bigint,text,boolean) to service_role;
