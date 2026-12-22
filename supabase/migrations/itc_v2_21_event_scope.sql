-- v2.21 일정: 개인 / 부서 구분, 대화 메시지에서 일정 등록
-- scope = 'personal' (나만) | 'dept' (같은 부서 모두). 예전 방 공유 일정(room_id)은 그대로 둔다.

create or replace function public.my_department()
returns text language sql stable security definer set search_path = '' as $$
  select nullif(trim(department), '') from public.profiles where id = auth.uid();
$$;

alter table public.events
  add column if not exists scope text not null default 'personal',
  add column if not exists department text,
  add column if not exists source_message_id uuid references public.messages(id) on delete set null,
  add column if not exists source_room_id uuid references public.rooms(id) on delete set null;

alter table public.events drop constraint if exists events_scope_check;
alter table public.events add constraint events_scope_check check (
  scope in ('personal', 'dept')
  and (scope <> 'dept' or (department is not null and room_id is null)));

-- 부서는 등록한 사람의 부서로 정해진다. 원본 메시지는 내가 볼 수 있는 방의 것만.
create or replace function public.before_event_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_room uuid;
begin
  if new.scope = 'dept' then
    new.room_id := null;
    new.department := public.my_department();
    if new.department is null then
      raise exception '내 정보에 부서가 없어 부서 일정을 만들 수 없어요.';
    end if;
  else
    new.department := null;
  end if;
  if new.source_message_id is not null then
    select room_id into v_room from public.messages where id = new.source_message_id;
    if v_room is null or not public.is_member(v_room) then
      raise exception '볼 수 없는 메시지예요.';
    end if;
    new.source_room_id := v_room;
  else
    new.source_room_id := null;
  end if;
  return new;
end $$;

drop trigger if exists events_before_insert on public.events;
create trigger events_before_insert before insert on public.events
  for each row execute function public.before_event_insert();

create or replace function public.before_event_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.id := old.id; new.created_by := old.created_by; new.created_at := old.created_at;
  new.source_message_id := old.source_message_id; new.source_room_id := old.source_room_id;
  if new.scope = 'dept' then
    new.room_id := null;
    new.department := coalesce(case when old.scope = 'dept' then old.department end, public.my_department());
    if new.department is null then
      raise exception '내 정보에 부서가 없어 부서 일정으로 바꿀 수 없어요.';
    end if;
  else
    new.department := null;
  end if;
  if new.starts_at is distinct from old.starts_at then new.reminded_at := null; end if;
  return new;
end $$;

-- 보기: 방 멤버 / 내 개인 일정 / 같은 부서
create or replace function public.can_see_event(e uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.events v where v.id = e and public.is_approved() and (
      (v.room_id is not null and public.is_member(v.room_id))
      or (v.scope = 'dept' and v.department = public.my_department())
      or (v.room_id is null and v.scope = 'personal' and v.created_by = auth.uid())));
$$;

drop policy if exists read on public.events;
create policy read on public.events for select using (
  public.is_approved() and (
    (room_id is not null and public.is_member(room_id))
    or (scope = 'dept' and department = public.my_department())
    or (room_id is null and scope = 'personal' and created_by = auth.uid())));

drop policy if exists add on public.events;
create policy add on public.events for insert with check (
  created_by = auth.uid() and public.is_approved()
  and (room_id is null or public.is_member(room_id))
  and (scope <> 'dept' or department = public.my_department()));

drop policy if exists edit on public.events;
create policy edit on public.events for update using (created_by = auth.uid()) with check (
  created_by = auth.uid() and public.is_approved()
  and (room_id is null or public.is_member(room_id)));

drop policy if exists remove on public.events;
create policy remove on public.events for delete using (
  created_by = auth.uid() or public.is_admin()
  or (room_id is not null and public.is_room_owner(room_id)));

grant update (scope) on public.events to authenticated;

-- 부서 일정은 같은 부서 사람에게 알림
create or replace function public.after_event()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.room_id is not null then
    perform public.notify(m.user_id, new.created_by, 'event',
              '일정 · ' || (select name from public.rooms where id = new.room_id),
              new.title || ' · ' || to_char(new.starts_at at time zone 'Asia/Seoul', 'MM/DD HH24:MI'), '#/calendar/' || new.id)
       from public.room_members m where m.room_id = new.room_id;
  elsif new.scope = 'dept' then
    perform public.notify(p.id, new.created_by, 'event',
              '부서 일정 · ' || new.department,
              new.title || ' · ' || to_char(new.starts_at at time zone 'Asia/Seoul', 'MM/DD HH24:MI'), '#/calendar/' || new.id)
       from public.profiles p
      where p.department = new.department and p.status = 'approved';
  end if;
  return new;
end $$;
