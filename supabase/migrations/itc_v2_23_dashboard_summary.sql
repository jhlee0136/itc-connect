-- itc_v2_23_dashboard_summary
-- 업무 현황: 담당자마다 숫자만이 아니라 무슨 일을 하는지도 보이게
-- people[].tasks = 진행 중 업무(최대 40), people[].done_tasks = 기간 안에 완료한 업무(최대 10).
-- 제목은 이미 '마감 지난 업무' 목록처럼 범위 안에서 보이고, 여는 건 can_open 인 업무만.

create or replace function public.task_dashboard(p_days int default 30, p_dept text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
  dept text;
  since timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)));
  week_end timestamptz := ((date_trunc('week', now() at time zone 'Asia/Seoul') + interval '7 days') at time zone 'Asia/Seoul');
  ppl uuid[];
  out jsonb;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'approved';
  if not found then raise exception '승인된 사용자만 쓸 수 있어요.'; end if;
  if me.role = 'admin' then
    dept := nullif(btrim(coalesce(p_dept, '')), '');
  elsif public.is_lead_title(me.title) then
    dept := nullif(btrim(coalesce(me.department, '')), '');
    if dept is null then raise exception '내 정보에 부서가 없어요. 부서를 정해야 부서 현황을 볼 수 있어요.'; end if;
  else
    raise exception '팀장 이상 직책이나 관리자만 볼 수 있어요.';
  end if;

  select coalesce(array_agg(id), '{}') into ppl from public.profiles
   where status = 'approved' and (dept is null or department = dept);

  with t as (
    select k.* from public.tasks k
     where k.assignee_id = any(ppl)
        or (k.assignee_id is null and (dept is null or k.created_by = any(ppl)))
  ), o as (select * from t where status <> 'done')
  select jsonb_build_object(
    'dept', dept,
    'is_admin', me.role = 'admin',
    'days', p_days,
    'departments', case when me.role = 'admin' then (
        select coalesce(jsonb_agg(d order by d), '[]') from (
          select distinct department d from public.profiles where status = 'approved' and coalesce(department, '') <> '') x)
      else '[]'::jsonb end,
    'totals', jsonb_build_object(
      'open', (select count(*) from o),
      'todo', (select count(*) from o where status = 'todo'),
      'doing', (select count(*) from o where status = 'doing'),
      'review', (select count(*) from o where status = 'review'),
      'late', (select count(*) from o where due_at < now()),
      'due_week', (select count(*) from o where due_at >= now() and due_at < week_end),
      'unassigned', (select count(*) from o where assignee_id is null),
      'created', (select count(*) from t where created_at >= since),
      'done', (select count(*) from t where status = 'done' and completed_at >= since),
      'done_late', (select count(*) from t where status = 'done' and completed_at >= since and due_at is not null and completed_at > due_at),
      'avg_days', (select round((avg(extract(epoch from completed_at - created_at)) / 86400)::numeric, 1)
                     from t where status = 'done' and completed_at >= since)),
    'people', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id,
        'open', (select count(*) from o where o.assignee_id = p.id),
        'doing', (select count(*) from o where o.assignee_id = p.id and o.status = 'doing'),
        'review', (select count(*) from o where o.assignee_id = p.id and o.status = 'review'),
        'late', (select count(*) from o where o.assignee_id = p.id and o.due_at < now()),
        'due_week', (select count(*) from o where o.assignee_id = p.id and o.due_at >= now() and o.due_at < week_end),
        'done', (select count(*) from t where t.assignee_id = p.id and t.status = 'done' and t.completed_at >= since),
        -- 무슨 일을 하는지: 진행 중 업무(마감 지난 것·마감 빠른 것 먼저)와 기간 안에 끝낸 업무
        'tasks', (select coalesce(jsonb_agg(x order by x.late desc, x.due_at nulls last, x.created_at), '[]') from (
            select o.id, o.title, o.status, o.priority, o.project_id, o.due_at, o.created_at,
                   coalesce(o.due_at < now(), false) late, public.can_view_task(o.id) can_open
              from o where o.assignee_id = p.id
             order by coalesce(o.due_at < now(), false) desc, o.due_at nulls last, o.created_at limit 40) x),
        'done_tasks', (select coalesce(jsonb_agg(x order by x.completed_at desc), '[]') from (
            select t.id, t.title, t.project_id, t.completed_at, public.can_view_task(t.id) can_open
              from t where t.assignee_id = p.id and t.status = 'done' and t.completed_at >= since
             order by t.completed_at desc limit 10) x)
      )), '[]') from public.profiles p where p.id = any(ppl)),
    'projects', (
      select coalesce(jsonb_agg(x), '[]') from (
        select t.project_id,
               count(*) filter (where t.status <> 'done') open,
               count(*) filter (where t.status <> 'done' and t.due_at < now()) late,
               count(*) filter (where t.status = 'done' and t.completed_at >= since) done
          from t group by t.project_id) x
       where x.open > 0 or x.done > 0),
    'weekly', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'week', to_char(w, 'YYYY-MM-DD'),
        'created', (select count(*) from t where (t.created_at at time zone 'Asia/Seoul') >= w and (t.created_at at time zone 'Asia/Seoul') < w + interval '7 days'),
        'done', (select count(*) from t where t.status = 'done' and (t.completed_at at time zone 'Asia/Seoul') >= w and (t.completed_at at time zone 'Asia/Seoul') < w + interval '7 days')
      ) order by w), '[]')
      from generate_series(date_trunc('week', now() at time zone 'Asia/Seoul') - interval '7 weeks',
                           date_trunc('week', now() at time zone 'Asia/Seoul'), interval '1 week') w),
    'late_tasks', (
      select coalesce(jsonb_agg(x order by x.due_at), '[]') from (
        select o.id, o.title, o.assignee_id, o.due_at, o.priority, o.project_id, o.status, public.can_view_task(o.id) can_open
          from o where o.due_at < now() order by o.due_at limit 30) x)
  ) into out;
  return out;
end $$;
revoke all on function public.task_dashboard(int, text) from public, anon;
grant execute on function public.task_dashboard(int, text) to authenticated;
