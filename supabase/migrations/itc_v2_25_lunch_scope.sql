-- itc_v2_25_lunch_scope
-- 점심 모임 공개 범위
--   team   : 만든 사람과 같은 부서만 보고 참여 (기본). 같은 부서에 '팀 점심 모집' 알림
--   open   : 누구나 (이전과 같음). 이미 있던 모임은 모두 open
--   invite : 만든 사람과 초대받은 사람만. 초대받은 사람에게 '점심 초대' 알림
-- 범위 밖 사람에게는 모임·참여자·후보·표·초대 목록이 모두 안 보이고, 참여·투표도 서버가 거절한다.
-- 이미 참여한 사람은(부서를 옮겨도) 계속 본다.

-- 1) 열 추가: 기존 모임은 open 으로 채운 뒤 기본값을 team 으로
alter table public.lunch_groups add column if not exists scope text not null default 'open';
alter table public.lunch_groups add column if not exists department text;
alter table public.lunch_groups alter column scope set default 'team';
alter table public.lunch_groups drop constraint if exists lunch_groups_scope_check;
alter table public.lunch_groups add constraint lunch_groups_scope_check check (scope in ('team', 'open', 'invite'));
alter table public.lunch_groups drop constraint if exists lunch_groups_team_dept_check;
alter table public.lunch_groups add constraint lunch_groups_team_dept_check check (scope <> 'team' or department is not null);

-- 2) 초대
create table if not exists public.lunch_invites (
  group_id   uuid not null references public.lunch_groups(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  invited_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index if not exists lunch_invites_user_idx on public.lunch_invites (user_id);
alter table public.lunch_invites enable row level security;
revoke insert, update on public.lunch_invites from authenticated, anon;
grant select, delete on public.lunch_invites to authenticated;

-- 3) 볼 수 있는가
create or replace function public.can_see_lunch(p_group uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.lunch_groups g
     where g.id = p_group and public.is_approved() and (
       g.created_by = auth.uid()
       or g.scope = 'open'
       or (g.scope = 'team' and g.department = public.my_department())
       or (g.scope = 'invite' and exists (select 1 from public.lunch_invites i where i.group_id = g.id and i.user_id = auth.uid()))
       or exists (select 1 from public.lunch_members m where m.group_id = g.id and m.user_id = auth.uid())));
$$;
revoke all on function public.can_see_lunch(uuid) from public, anon;
grant execute on function public.can_see_lunch(uuid) to authenticated;

-- 4) 부서는 서버가 정한다 (팀 점심 = 만든 사람의 부서)
create or replace function public.before_lunch_group() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.scope is not distinct from old.scope then
    new.department := old.department;
    return new;
  end if;
  if new.scope = 'team' then
    select nullif(btrim(department), '') into new.department from public.profiles where id = new.created_by;
    if new.department is null then
      raise exception '내 정보에 부서가 없어 팀 점심을 만들 수 없어요. 누구나 또는 초대로 골라 주세요.';
    end if;
  else
    new.department := null;
  end if;
  return new;
end $$;
drop trigger if exists lunch_groups_before on public.lunch_groups;
create trigger lunch_groups_before before insert or update on public.lunch_groups
for each row execute function public.before_lunch_group();

-- 5) 만들면 만든 사람이 참여 + 팀 점심이면 같은 부서에 알림
create or replace function public.after_lunch_group() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.lunch_members (group_id, user_id) values (new.id, new.created_by) on conflict do nothing;
  if new.scope = 'team' then
    perform public.notify(p.id, new.created_by, 'lunch_new',
              '팀 점심 모집 · ' || public.display_name(new.created_by),
              to_char(new.meet_at at time zone 'Asia/Seoul', 'MM/DD HH24:MI') || ' · ' || new.place_name, '#/lunch')
       from public.profiles p
      where p.status = 'approved' and p.department = new.department and p.id <> new.created_by;
  end if;
  return new;
end $$;

-- 6) 초대 알림
create or replace function public.after_lunch_invite() returns trigger
language plpgsql security definer set search_path = '' as $$
declare g public.lunch_groups;
begin
  select * into g from public.lunch_groups where id = new.group_id;
  perform public.notify(new.user_id, new.invited_by, 'lunch_invite',
            public.display_name(new.invited_by) || '님의 점심 초대',
            to_char(g.meet_at at time zone 'Asia/Seoul', 'MM/DD HH24:MI') || ' · ' || g.place_name, '#/lunch');
  return new;
end $$;
drop trigger if exists lunch_invites_after on public.lunch_invites;
create trigger lunch_invites_after after insert on public.lunch_invites
for each row execute function public.after_lunch_invite();

-- 7) 초대하기: 모임을 연 사람만, 초대 모임에만
create or replace function public.invite_lunch(p_group uuid, p_users uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare g public.lunch_groups;
begin
  select * into g from public.lunch_groups where id = p_group;
  if g is null then raise exception '모임을 찾을 수 없어요.'; end if;
  if g.created_by <> auth.uid() then raise exception '모임을 연 사람만 초대할 수 있어요.'; end if;
  if g.scope <> 'invite' then raise exception '초대 모임에서만 초대할 수 있어요.'; end if;
  if g.meet_at < now() then raise exception '지난 모임이에요.'; end if;
  insert into public.lunch_invites (group_id, user_id, invited_by)
  select p_group, p.id, auth.uid() from public.profiles p
   where p.id = any(coalesce(p_users, '{}')) and p.status = 'approved' and p.id <> g.created_by
  on conflict do nothing;
end $$;
revoke all on function public.invite_lunch(uuid, uuid[]) from public, anon;
grant execute on function public.invite_lunch(uuid, uuid[]) to authenticated;

-- 8) 참여·투표: 볼 수 있는 모임만
create or replace function public.join_lunch(p_group uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare g public.lunch_groups;
begin
  if not public.is_approved() then raise exception '승인된 사용자만 쓸 수 있어요.'; end if;
  select * into g from public.lunch_groups where id = p_group for update;
  if g is null or not public.can_see_lunch(p_group) then raise exception '모임을 찾을 수 없어요.'; end if;
  if g.meet_at < now() then raise exception '지난 모임이에요.'; end if;
  if g.max_members is not null and (select count(*) from public.lunch_members where group_id = p_group) >= g.max_members then
    raise exception '자리가 다 찼어요.';
  end if;
  insert into public.lunch_members (group_id, user_id) values (p_group, auth.uid()) on conflict do nothing;
  perform public.notify(g.created_by, auth.uid(), 'lunch_join',
            public.display_name(auth.uid()) || '님이 점심 모임에 참여해요', g.place_name, '#/lunch');
end $$;

create or replace function public.vote_lunch(p_group uuid, p_candidate uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare g public.lunch_groups;
begin
  if not public.is_approved() then raise exception '승인된 사용자만 쓸 수 있어요.'; end if;
  select * into g from public.lunch_groups where id = p_group;
  if g is null or not public.can_see_lunch(p_group) then raise exception '모임을 찾을 수 없어요.'; end if;
  if g.meet_at < now() then raise exception '지난 모임이에요.'; end if;
  if not g.voting then raise exception '투표가 끝났어요.'; end if;
  if not exists (select 1 from public.lunch_candidates where id = p_candidate and group_id = p_group) then
    raise exception '후보를 찾을 수 없어요.';
  end if;
  insert into public.lunch_votes (group_id, user_id, candidate_id) values (p_group, auth.uid(), p_candidate)
  on conflict (group_id, user_id) do update set candidate_id = excluded.candidate_id, created_at = now();
  insert into public.lunch_members (group_id, user_id) values (p_group, auth.uid()) on conflict do nothing;
end $$;

-- 9) 장소 투표로 모임 열기: 범위와 초대할 사람을 함께 받는다
drop function if exists public.create_lunch_vote(timestamptz, text, jsonb);
create or replace function public.create_lunch_vote(p_meet_at timestamptz, p_note text, p_cands jsonb,
                                                    p_scope text default 'team', p_invitees uuid[] default '{}')
returns uuid language plpgsql security definer set search_path = '' as $$
declare g uuid; n int;
begin
  if not public.is_approved() then raise exception '승인된 사용자만 쓸 수 있어요.'; end if;
  if p_meet_at < now() then raise exception '이미 지난 시각이에요.'; end if;
  if coalesce(p_scope, 'team') not in ('team', 'open', 'invite') then raise exception '공개 범위를 골라 주세요.'; end if;
  n := jsonb_array_length(coalesce(p_cands, '[]'));
  if n < 2 or n > 6 then raise exception '후보는 2~6곳으로 골라 주세요.'; end if;
  insert into public.lunch_groups (created_by, place_name, note, meet_at, voting, scope)
  values (auth.uid(), '장소 투표 중', left(coalesce(p_note, ''), 300), p_meet_at, true, coalesce(p_scope, 'team')) returning id into g;
  insert into public.lunch_candidates (group_id, place_name, place_id, place_address, place_url, category)
  select g, left(trim(c ->> 'place_name'), 100), c ->> 'place_id', c ->> 'place_address', c ->> 'place_url', c ->> 'category'
    from jsonb_array_elements(p_cands) c where coalesce(trim(c ->> 'place_name'), '') <> '';
  if p_scope = 'invite' then perform public.invite_lunch(g, p_invitees); end if;
  return g;
end $$;
revoke all on function public.create_lunch_vote(timestamptz, text, jsonb, text, uuid[]) from public, anon;
grant execute on function public.create_lunch_vote(timestamptz, text, jsonb, text, uuid[]) to authenticated;

-- 10) 읽기 권한: 범위 안에서만
drop policy if exists read on public.lunch_groups;
create policy read on public.lunch_groups for select to authenticated using (public.can_see_lunch(id));
drop policy if exists read on public.lunch_members;
create policy read on public.lunch_members for select to authenticated using (public.can_see_lunch(group_id));
drop policy if exists read on public.lunch_candidates;
create policy read on public.lunch_candidates for select to authenticated using (public.can_see_lunch(group_id));
drop policy if exists read on public.lunch_votes;
create policy read on public.lunch_votes for select to authenticated using (public.can_see_lunch(group_id));
drop policy if exists read on public.lunch_invites;
create policy read on public.lunch_invites for select to authenticated using (public.can_see_lunch(group_id));
-- 초대 취소: 모임을 연 사람, 또는 초대받은 본인(거절)
drop policy if exists remove on public.lunch_invites;
create policy remove on public.lunch_invites for delete to authenticated using (
  user_id = auth.uid() or exists (select 1 from public.lunch_groups g where g.id = group_id and g.created_by = auth.uid()));

grant insert (scope) on public.lunch_groups to authenticated;
grant update (scope) on public.lunch_groups to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.lunch_invites;
exception when duplicate_object then null; end $$;
