alter table public.messages
  add column if not exists campaign_name text,
  add column if not exists campaign_followup boolean not null default false,
  add column if not exists reply_to_wa_message_id text,
  add column if not exists campaign_human_reply boolean not null default false;

create index if not exists idx_messages_campaign_analytics
  on public.messages (user_id, lower(campaign_name), created_at, id)
  where campaign_name is not null and direction = 'outgoing';
create index if not exists idx_messages_campaign_reply_context
  on public.messages (user_id, lead_id, wa_message_id)
  where direction = 'outgoing' and wa_message_id <> '';

create or replace function public.appx_campaign_analytics(p_user uuid, p_campaign text default null, p_day date default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  response jsonb;
  day_start timestamptz := p_day::timestamp at time zone 'Asia/Kolkata';
  day_end timestamptz := (p_day + 1)::timestamp at time zone 'Asia/Kolkata';
begin
  if p_campaign is null then
    with entries as (
      select m.campaign_name as name, max(m.created_at) as latest, count(*) filter (where not m.campaign_followup) as attempts
      from public.messages m
      where m.user_id = p_user and m.direction = 'outgoing' and m.campaign_name is not null
      group by m.campaign_name
      union all
      select left(trim(l.campaign_name), 100), null, 0
      from public.leads l where l.user_id = p_user
        and lower(trim(l.campaign_name)) not in ('', 'appx (marketing)', 'meta whatsapp campaign')
      group by left(trim(l.campaign_name), 100)
    ), groups as (
      select lower(name) as key, min(name) as name, max(latest) as latest, sum(attempts) as attempts
      from entries group by lower(name)
    )
    select coalesce(jsonb_agg(to_jsonb(g) order by g.latest desc nulls last, g.name), '[]'::jsonb)
    into response from groups g;
    return response;
  end if;

  with named as materialized (
    select m.id, m.lead_id, m.campaign_name, m.campaign_followup, m.delivery_status, m.wa_message_id, m.created_at
    from public.messages m
    where m.user_id = p_user and m.direction = 'outgoing' and lower(m.campaign_name) = p_campaign
      and (day_start is null or (m.created_at >= day_start and m.created_at < day_end))
  ), latest as (
    select distinct on (n.lead_id) n.lead_id, n.delivery_status
    from named n where not n.campaign_followup
    order by n.lead_id, n.created_at desc, n.id desc
  ), earliest_accepted as (
    select lead_id, min(created_at) since from named where wa_message_id <> '' and not campaign_followup group by lead_id
  ), replies as materialized (
    select distinct on (r.lead_id) r.lead_id, r.created_at, r.body
    from earliest_accepted e join public.messages r on r.user_id = p_user and r.lead_id = e.lead_id
      and r.direction = 'incoming' and r.campaign_human_reply and r.created_at >= e.since
    cross join lateral (
      select m.id from public.messages m
      where m.user_id = p_user and m.lead_id = r.lead_id and m.direction = 'outgoing' and m.wa_message_id <> ''
        and (m.created_at, m.id) < (r.created_at, r.id)
        and (
          (r.reply_to_wa_message_id is not null and m.wa_message_id = r.reply_to_wa_message_id)
          or (r.reply_to_wa_message_id is null and m.body like '[Template: %'
            and m.created_at >= r.created_at - interval '7 days')
        )
      order by m.created_at desc, m.id desc limit 1
    ) matched join named n on n.id = matched.id
    order by r.lead_id, r.created_at desc, r.id desc
  ), reply_sample as (
    select r.lead_id, l.name, r.created_at, left(r.body, 220) as preview
    from replies r join public.leads l on l.user_id = p_user and l.id = r.lead_id
    order by r.created_at desc limit 15
  ), legacy as (
    select count(*) total from public.leads l where l.user_id = p_user and lower(left(trim(l.campaign_name), 100)) = p_campaign
      and not exists (select 1 from public.messages m where m.user_id = p_user and m.lead_id = l.id
        and m.direction = 'outgoing' and lower(m.campaign_name) = p_campaign)
  )
  select jsonb_build_object(
    'attempts', (select count(*) from named where not campaign_followup),
    'accepted', (select count(*) from named where not campaign_followup and wa_message_id <> ''),
    'followups', (select count(*) from named where campaign_followup and wa_message_id <> ''),
    'recipients', (select count(*) from latest),
    'delivered', (select count(*) from latest where lower(delivery_status) in ('delivered','read')),
    'read', (select count(*) from latest where lower(delivery_status) = 'read'),
    'failed', (select count(*) from latest where lower(delivery_status) = 'failed'),
    'pending', (select count(*) from latest where lower(coalesce(delivery_status,'')) not in ('delivered','read','failed','unknown')),
    'unconfirmed', (select count(*) from latest where lower(delivery_status) = 'unknown'),
    'replied', (select count(*) from replies),
    'recent_replies', (select coalesce(jsonb_agg(to_jsonb(s) order by s.created_at desc), '[]'::jsonb) from reply_sample s),
    'legacy_leads', (select total from legacy)
  ) into response;
  return response;
end;
$$;

revoke all on function public.appx_campaign_analytics(uuid,text,date) from public, anon, authenticated;
grant execute on function public.appx_campaign_analytics(uuid,text,date) to service_role;

create or replace function public.appx_regular_attempts(p_user uuid)
returns bigint language sql stable security invoker set search_path = '' as $$
  select count(*)
  from public.messages m join public.leads l on m.user_id = l.user_id and m.lead_id = l.id
  where m.user_id = p_user and m.direction = 'outgoing' and m.wa_message_id <> ''
    and m.body like '[Template: %' and m.campaign_name is null
    and lower(trim(coalesce(l.campaign_name, ''))) in ('', 'appx (marketing)', 'meta whatsapp campaign');
$$;
revoke all on function public.appx_regular_attempts(uuid) from public, anon, authenticated;
grant execute on function public.appx_regular_attempts(uuid) to service_role;
