-- itc_v2_19_task_projects
-- 업무와 대화를 분리한다.
--  · 새 업무는 대화방에 묶이지 않는다(room_id 는 항상 비움). 담당자는 방 멤버가 아니어도 된다.
--  · 예전에 방에 묶여 만든 업무는 그대로 두고, 방 멤버 + 요청자·담당자가 볼 수 있다.
--  · 업무 분류(프로젝트)를 새로 만든다. 승인된 사람은 모두 보고 만들 수 있고,
--    고치기·지우기는 만든 사람과 관리자만 한다. 분류를 지우면 업무는 '분류 없음'이 된다.

create table if not exists public.task_projects (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 40),
  description text not null default '' check (char_length(description) <= 500),
  color       text not null default 'blue' check (color in ('blue','green','orange','red','purple','teal','gray')),
  archived    boolean not null default false,
  created_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);

alter table public.tasks add column if not exists project_id uuid references public.task_projects(id) on delete set null;
create index if not exists tasks_project_idx on public.tasks (project_id, status);
create index if not exists tasks_created_by_idx on public.tasks (created_by, status);

-- 업무 편집 권한: 요청자·담당자, 그리고 (예전 방 업무라면) 그 방 멤버
create or replace function public.can_see_task(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tasks k where k.id = t and public.is_approved() and (
      auth.uid() in (k.created_by, k.assignee_id)
      or (k.room_id is not null and public.is_member(k.room_id))));
$$;

create or replace function public.before_task() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.room_id := null;               -- 업무는 대화방과 따로
  else
    new.created_by := old.created_by;
    new.room_id := old.room_id;
  end if;
  if new.status = 'done' and (tg_op = 'INSERT' or old.status <> 'done') then new.completed_at := now(); end if;
  if new.status <> 'done' then new.completed_at := null; end if;
  if tg_op = 'UPDATE' and new.due_at is distinct from old.due_at then new.due_reminded_at := null; end if;
  new.updated_at := now();
  return new;
end $$;

-- 업무 정책
drop policy if exists read on public.tasks;
-- 요청자·담당자 조건은 행 자체로 판단해야 insert ... returning 이 막히지 않는다 (itc_v2_19b)
create policy read on public.tasks for select to authenticated
  using (public.is_approved() and (
    auth.uid() = created_by or auth.uid() = assignee_id
    or (room_id is not null and public.is_member(room_id))
    or public.can_view_task(id)));
drop policy if exists add on public.tasks;
create policy add on public.tasks for insert to authenticated with check (public.is_approved());
drop policy if exists remove on public.tasks;
create policy remove on public.tasks for delete to authenticated
  using (created_by = auth.uid() or public.is_admin() or (room_id is not null and public.is_room_owner(room_id)));

revoke update on public.tasks from authenticated;
grant update (title, description, status, priority, assignee_id, due_at, project_id) on public.tasks to authenticated;

-- 분류 정책
alter table public.task_projects enable row level security;
revoke all on public.task_projects from anon, authenticated;
grant select, insert, delete on public.task_projects to authenticated;
grant update (name, description, color, archived) on public.task_projects to authenticated;

create policy read on public.task_projects for select to authenticated using (public.is_approved());
create policy add on public.task_projects for insert to authenticated
  with check (public.is_approved() and created_by = auth.uid());
create policy edit on public.task_projects for update to authenticated
  using (created_by = auth.uid() or public.is_admin()) with check (public.is_approved());
create policy remove on public.task_projects for delete to authenticated
  using (created_by = auth.uid() or public.is_admin());

-- 분류 이름·색이 바뀌면 화면이 바로 따라오게
alter publication supabase_realtime add table public.task_projects;
