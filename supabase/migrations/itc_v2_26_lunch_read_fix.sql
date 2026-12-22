-- itc_v2_26_lunch_read_fix
-- 모임을 만들면서 바로 돌려받을 때(insert ... returning) '권한이 없어요'가 나던 문제.
-- 읽기 규칙이 can_see_lunch(id) 로 lunch_groups 를 다시 조회했는데, 같은 명령에서 막 넣은 행은 그 조회에 안 보인다.
-- 모임 행의 값(만든 사람·범위·부서)은 직접 보고, 초대·참여 여부만 다른 표에서 확인한다.
drop policy if exists read on public.lunch_groups;
create policy read on public.lunch_groups for select to authenticated using (
  public.is_approved() and (
    created_by = auth.uid()
    or scope = 'open'
    or (scope = 'team' and department = public.my_department())
    or (scope = 'invite' and exists (select 1 from public.lunch_invites i where i.group_id = id and i.user_id = auth.uid()))
    or exists (select 1 from public.lunch_members m where m.group_id = id and m.user_id = auth.uid())));
