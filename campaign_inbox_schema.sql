create or replace function public.appx_campaign_inbox(p_user uuid, p_campaign text, p_day date default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with sends as materialized (
    select m.id, m.lead_id, m.body, m.wa_message_id, m.created_at
    from public.messages m
    where m.user_id = p_user and m.direction = 'outgoing' and lower(m.campaign_name) = p_campaign
      and (p_day is null or (
        m.created_at >= (p_day::timestamp at time zone 'Asia/Kolkata')
        and m.created_at < ((p_day + 1)::timestamp at time zone 'Asia/Kolkata')
      ))
  ), recipients as (
    select s.lead_id, min(s.created_at) filter (where s.wa_message_id <> '') as first_sent
    from sends s group by s.lead_id
  ), replies as (
    select distinct on (r.lead_id) r.lead_id, r.body, r.created_at
    from recipients c join public.messages r on r.user_id = p_user and r.lead_id = c.lead_id
      and r.direction = 'incoming' and r.campaign_human_reply and r.created_at >= c.first_sent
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
    ) matched join sends s on s.id = matched.id
    order by r.lead_id, r.created_at desc, r.id desc
  ), last_send as (
    select distinct on (lead_id) lead_id, body, created_at
    from sends order by lead_id, created_at desc, id desc
  ), scoped as (
    select l.id, l.name, l.phone, l.business_name, l.status, l.reply_type, l.ticket_state,
      l.unread_count, l.detected_category, l.tags, l.last_incoming_at, l.updated_at, l.ai_paused,
      l.demo_date, l.followup_date, l.deal_value, l.notes,
      left(r.body, 320) as campaign_reply, left(coalesce(r.body, s.body, ''), 320) as campaign_preview,
      greatest(s.created_at, r.created_at, l.created_at) as campaign_activity_at,
      s.lead_id is null as campaign_untracked
    from public.leads l
    left join last_send s on s.lead_id = l.id
    left join replies r on r.lead_id = l.id
    where l.user_id = p_user and (s.lead_id is not null or (
      p_day is null and lower(left(trim(l.campaign_name), 100)) = p_campaign
    ))
  )
  select coalesce(jsonb_agg(to_jsonb(c) order by c.campaign_activity_at desc, c.id desc), '[]'::jsonb)
  from scoped c;
$$;

revoke all on function public.appx_campaign_inbox(uuid,text,date) from public, anon, authenticated;
grant execute on function public.appx_campaign_inbox(uuid,text,date) to service_role;
