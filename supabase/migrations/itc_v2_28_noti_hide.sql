-- itc_v2_28_noti_hide
-- 알림 숨기기: 지우지 않고 hidden_at 을 적어 목록에서만 뺀다. 숨긴 알림 보기에서 다시 보이게 할 수 있다.
alter table public.notifications add column if not exists hidden_at timestamptz;
grant update (hidden_at) on public.notifications to authenticated;
create index if not exists notifications_user_visible_idx on public.notifications (user_id, created_at desc) where hidden_at is null;
