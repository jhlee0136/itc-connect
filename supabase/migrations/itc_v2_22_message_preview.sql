-- v2.22 새 메시지 미리보기 설정
-- full   = 보낸 사람 + 내용 (기본)
-- sender = 보낸 사람만 (내용 숨김)
-- off    = 앱 안 팝업을 띄우지 않음
-- 휴대폰 푸시도 full 일 때만 내용을 싣는다 (sender·off 는 '새 메시지가 왔어요').

alter table public.profiles
  add column if not exists message_preview text not null default 'full';
alter table public.profiles drop constraint if exists profiles_message_preview_check;
alter table public.profiles add constraint profiles_message_preview_check
  check (message_preview in ('full', 'sender', 'off'));
grant update (message_preview) on public.profiles to authenticated;

-- 내용을 보여도 되는 사람만 골라낸다
create or replace function public.preview_ok(p_users uuid[])
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(p.id), '{}') from public.profiles p
   where p.id = any(p_users) and p.message_preview = 'full';
$$;
revoke execute on function public.preview_ok(uuid[]) from public, anon, authenticated;

create or replace function public.after_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r public.rooms; who text; preview text; link text;
  mentioned uuid[]; everyone boolean; parent public.messages; targets uuid[]; shown uuid[]; hidden uuid[];
begin
  select * into r from public.rooms where id = new.room_id;
  who := public.display_name(new.sender_id);
  preview := case when new.body <> '' then public.plain_text(new.body) else '파일: ' || coalesce(new.file_name, '') end;
  link := '#/room/' || new.room_id || case when new.parent_id is not null then '/thread/' || new.parent_id else '' end;

  if new.parent_id is null then
    update public.rooms set last_message_at = new.created_at,
           last_message_preview = left(who || ': ' || preview, 120) where id = new.room_id;
  else
    update public.messages set reply_count = reply_count + 1, last_reply_at = new.created_at
     where id = new.parent_id returning * into parent;
  end if;

  select coalesce(array_agg(distinct m.user_id), '{}') into mentioned
    from public.room_members m
   where m.room_id = new.room_id and m.user_id <> new.sender_id
     and m.user_id::text in (select (regexp_matches(new.body, '@\[[^\]]{1,40}\]\(([0-9a-f-]{36})\)', 'g'))[1]);
  everyone := r.kind = 'group' and new.body ~ '@\[[^\]]{1,40}\]\(all\)';
  if everyone then
    select coalesce(array_agg(m.user_id), '{}') into mentioned
      from public.room_members m where m.room_id = new.room_id and m.user_id <> new.sender_id;
  end if;

  perform public.notify(u, new.sender_id, 'mention',
            who || '님이 나를 언급했어요' || case when r.kind = 'group' then ' · ' || r.name else '' end,
            preview, link)
     from unnest(mentioned) u;

  if new.parent_id is not null then
    select coalesce(array_agg(distinct x), '{}') into targets from (
      select parent.sender_id x
      union select sender_id from public.messages where parent_id = new.parent_id
    ) t where x is not null and x <> new.sender_id and not (x = any(mentioned));
    perform public.notify(u, new.sender_id, 'reply',
              who || '님이 스레드에 답장했어요', preview, link) from unnest(targets) u;
  else
    select coalesce(array_agg(m.user_id), '{}') into targets
      from public.room_members m
     where m.room_id = new.room_id and m.user_id <> new.sender_id and not m.muted
       and not (m.user_id = any(mentioned));
    targets := public.awake_users(targets);
    if cardinality(targets) > 0 then
      shown := public.preview_ok(targets);
      select coalesce(array_agg(u), '{}') into hidden from unnest(targets) u where not (u = any(shown));
      if cardinality(shown) > 0 then
        perform public.send_push(shown,
          case when r.kind = 'dm' then who else r.name end,
          case when r.kind = 'dm' then preview else who || ': ' || preview end, link);
      end if;
      if cardinality(hidden) > 0 then
        perform public.send_push(hidden,
          case when r.kind = 'dm' then who else r.name end,
          case when r.kind = 'dm' then '새 메시지가 왔어요' else who || '님의 새 메시지' end, link);
      end if;
    end if;
  end if;
  return new;
end $$;

-- 멘션·스레드 답장 푸시도 내용 숨김 설정을 따른다 (알림함에는 내용이 그대로 남는다)
create or replace function public.on_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
declare targets uuid[] := array[new.user_id]; body text := new.body;
begin
  -- 대화 알림(멘션·스레드 답장)은 업무 시간 외 푸시를 보내지 않는다. 알림함에는 그대로 남는다.
  if new.type in ('mention', 'reply') then
    targets := public.awake_users(targets);
    if cardinality(public.preview_ok(array[new.user_id])) = 0 then
      body := '내용은 앱에서 확인하세요.';
    end if;
  end if;
  if cardinality(targets) > 0 then
    perform public.send_push(targets, new.title, body, new.link);
  end if;
  return new;
end $$;
