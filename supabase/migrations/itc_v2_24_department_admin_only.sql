-- itc_v2_24_department_admin_only
-- 부서는 부서 일정·업무 현황 범위를 정하는 값이라 본인이 못 바꾸고 관리자만 정한다 (직책과 같은 방식).
revoke update (department) on public.profiles from authenticated, anon;

create or replace function public.set_member_department(p_user uuid, p_department text) returns void
language plpgsql security definer set search_path = '' as $$
declare v text := nullif(btrim(coalesce(p_department, '')), '');
begin
  if not public.is_admin() then raise exception '관리자만 부서를 정할 수 있어요.'; end if;
  if v is not null and char_length(v) > 40 then raise exception '부서 이름은 40자까지 쓸 수 있어요.'; end if;
  update public.profiles set department = v where id = p_user;
  if not found then raise exception '사용자를 찾을 수 없어요.'; end if;
end $$;
revoke all on function public.set_member_department(uuid, text) from public, anon;
grant execute on function public.set_member_department(uuid, text) to authenticated;
