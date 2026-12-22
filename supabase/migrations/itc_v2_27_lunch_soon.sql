-- itc_v2_27_lunch_soon
-- 점심 모임 30분 전: 참여한 사람 모두에게 알림(lunch_soon). 알림 행이 생기면 휴대폰 푸시도 같이 간다.
-- 1분마다 돌고, 모임마다 한 번만 보낸다(lunch_groups.reminded_at).
-- 30분이 안 남은 때 만든 모임은 다음 1분 안에 바로 보낸다. 만든 사람도 참여자라 같이 받는다.

alter table public.lunch_groups add column if not exists reminded_at timestamptz;

create or replace function public.run_lunch_soon() returns void
language plpgsql security definer set search_path = '' as $$
declare g record;
begin
  for g in
    update public.lunch_groups
       set reminded_at = now()
     where reminded_at is null
       and meet_at > now()
       and meet_at <= now() + interval '30 minutes'
    returning id, place_name, meet_at, voting
  loop
    perform public.notify(m.user_id, null, 'lunch_soon',
              '곧 점심 · ' || case when g.voting then '장소 투표 중' else g.place_name end,
              to_char(g.meet_at at time zone 'Asia/Seoul', 'HH24:MI') || '에 만나요 · '
                || (select count(*) from public.lunch_members x where x.group_id = g.id) || '명',
              '#/lunch')
       from public.lunch_members m
      where m.group_id = g.id;
  end loop;
end $$;
revoke all on function public.run_lunch_soon() from public, anon, authenticated;

-- 같은 이름의 작업이 있으면 지우고 다시 건다
do $$ begin
  perform cron.unschedule('itc-lunch-soon');
exception when others then null; end $$;
select cron.schedule('itc-lunch-soon', '* * * * *', 'select public.run_lunch_soon()');
