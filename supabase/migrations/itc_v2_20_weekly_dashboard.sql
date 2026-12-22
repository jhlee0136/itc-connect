-- itc_v2_20_weekly_dashboard
-- 1) 직책: 담당·팀장·센터장·부처장·처장 중 하나. 관리자만 정한다(set_member_title).
--    직책이 팀장 이상(팀장·센터장·부처장·처장)이면 자기 부서 사람들의 업무 현황을 본다(is_lead_title).
-- 2) 현황 대시보드: task_dashboard(p_days, p_dept) 가 집계를 돌려준다.
--    관리자 = 전체 또는 고른 부서, 팀장 = 자기 부서만. 지연 업무는 제목까지 보이고,
--    내가 열어 볼 권한이 있는 업무만 can_open = true.
-- 3) 주간 요약 알림: 매주 월요일 08:30(KST)에 run_weekly_summary() 가
--    내가 맡은 업무(이번 주 마감·마감 지남·진행 중)·내 검토 대기·지난주 완료를 알린다.
--    팀장에게는 부서 현황도 한 건 더 보낸다. 내 정보에서 끌 수 있다(weekly_summary).

alter table public.profiles add column if not exists weekly_summary boolean not null default true;
grant update (weekly_summary) on public.profiles to authenticated;

-- 직책은 정해진 다섯 가지만, 본인은 못 고친다
alter table public.profiles drop constraint if exists profiles_title_check;
alter table public.profiles add constraint profiles_title_check
  check (title is null or title in ('담당','팀장','센터장','부처장','처장'));
revoke update (title) on public.profiles from authenticated;

create or replace function public.is_lead_title(t text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(t in ('팀장','센터장','부처장','처장'), false);
$$;

-- 관리자가 직책을 정한다 (비우면 직책 없음)
create or replace function public.set_member_title(p_user uuid, p_title text) returns void
language plpgsql security definer set search_path = '' as $$
declare v text := nullif(btrim(coalesce(p_title, '')), '');
begin
  if not public.is_admin() then raise exception '관리자만 할 수 있어요.'; end if;
  if v is not null and v not in ('담당','팀장','센터장','부처장','처장') then
    raise exception '직책은 담당·팀장·센터장·부처장·처장 중에서 골라 주세요.';
  end if;
  update public.profiles set title = v where id = p_user;
  if not found then raise exception '사용자를 찾을 수 없어요.'; end if;
end $$;
revoke all on function public.set_member_title(uuid, text) from public, anon;
grant execute on function public.set_member_title(uuid, text) to authenticated;

-- ── 현황 집계 ──────────────────────────────────────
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
        'done', (select count(*) from t where t.assignee_id = p.id and t.status = 'done' and t.completed_at >= since)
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

-- ── 주간 요약 알림 ──────────────────────────────────
create or replace function public.run_weekly_summary() returns void
language plpgsql security definer set search_path = '' as $$
declare
  u record;
  week_end timestamptz := ((date_trunc('week', now() at time zone 'Asia/Seoul') + interval '7 days') at time zone 'Asia/Seoul');
  n_open int; n_late int; n_week int; n_review int; n_done int;
  parts text[];
begin
  for u in select id, department, public.is_lead_title(title) is_lead from public.profiles where status = 'approved' and weekly_summary loop
    select count(*) filter (where status <> 'done'),
           count(*) filter (where status <> 'done' and due_at < now()),
           count(*) filter (where status <> 'done' and due_at >= now() and due_at < week_end),
           count(*) filter (where status = 'done' and completed_at >= now() - interval '7 days')
      into n_open, n_late, n_week, n_done
      from public.tasks where assignee_id = u.id;
    select count(*) into n_review from public.tasks where created_by = u.id and status = 'review';

    if n_open + n_review + n_done > 0 then
      parts := array[]::text[];
      if n_week > 0 then parts := parts || ('이번 주 마감 ' || n_week || '건'); end if;
      if n_late > 0 then parts := parts || ('마감 지남 ' || n_late || '건'); end if;
      parts := parts || ('진행 중 ' || n_open || '건');
      if n_review > 0 then parts := parts || ('내 검토 대기 ' || n_review || '건'); end if;
      parts := parts || ('지난주 완료 ' || n_done || '건');
      perform public.notify(u.id, null, 'task_weekly', '이번 주 업무 요약', array_to_string(parts, ' · '), '#/tasks');
    end if;

    if u.is_lead and coalesce(u.department, '') <> '' then
      select count(*) filter (where k.status <> 'done'),
             count(*) filter (where k.status <> 'done' and k.due_at < now()),
             count(*) filter (where k.status = 'done' and k.completed_at >= now() - interval '7 days')
        into n_open, n_late, n_done
        from public.tasks k join public.profiles p on p.id = k.assignee_id
       where p.department = u.department and p.status = 'approved';
      perform public.notify(u.id, null, 'task_weekly', '부서 주간 현황 · ' || u.department,
                            '진행 중 ' || n_open || '건 · 마감 지남 ' || n_late || '건 · 지난주 완료 ' || n_done || '건', '#/dashboard');
    end if;
  end loop;
end $$;
revoke all on function public.run_weekly_summary() from public, anon, authenticated;

-- 매주 월요일 08:30 KST = 일요일 23:30 UTC
select cron.schedule('itc-weekly-summary', '30 23 * * 0', 'select public.run_weekly_summary()');
