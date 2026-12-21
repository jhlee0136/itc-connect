-- ITC CONNECT 웹앱 DB (Supabase)
-- 로그인: Google(Supabase Auth) → 가입 대기(pending) → 관리자가 승인(approved)해야 사용 가능
-- 알림: notifications 에 쌓이면 push_config 의 서버 함수로 휴대폰·PC 푸시를 보낸다
-- 빈 프로젝트에서 한 번 실행. 실행 후 admin_emails, push_config 를 채운다 (SETUP.md)

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- ───────────────────────── 사람 ─────────────────────────
create table public.admin_emails (email text primary key);  -- 이 주소로 처음 로그인하면 바로 관리자

create table public.profiles (
  id          uuid primary key references auth.users on delete cascade,
  email       text not null,
  name        text not null default '' check (char_length(name) <= 40),
  avatar_url  text,
  department  text check (char_length(department) <= 40),
  title       text check (char_length(title) <= 40),        -- 직책
  phone_ext   text check (char_length(phone_ext) <= 20),    -- 내선번호
  status      text not null default 'pending' check (status in ('pending','approved','rejected','suspended')),
  role        text not null default 'member' check (role in ('member','admin')),
  created_at  timestamptz not null default now(),
  approved_at timestamptz,
  approved_by uuid references public.profiles(id) on delete set null
);

create function public.is_approved() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'approved');
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'approved' and role = 'admin');
$$;

-- ───────────────────────── 대화 ─────────────────────────
create table public.rooms (
  id                   uuid primary key default gen_random_uuid(),
  kind                 text not null default 'group' check (kind in ('group','dm')),
  name                 text not null default '' check (char_length(name) <= 60),
  description          text check (char_length(description) <= 500),
  is_public            boolean not null default true,
  created_by           uuid references public.profiles(id) on delete set null,
  dm_key               text unique,                 -- 1:1 방 중복 방지
  last_message_at      timestamptz,
  last_message_preview text,
  created_at           timestamptz not null default now()
);

create table public.room_members (
  room_id      uuid not null references public.rooms(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  role         text not null default 'member' check (role in ('owner','member')),
  last_read_at timestamptz not null default now(),
  muted        boolean not null default false,
  joined_at    timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index on public.room_members (user_id);

create function public.is_member(r uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_approved() and exists (
    select 1 from public.room_members where room_id = r and user_id = auth.uid());
$$;

create function public.is_room_owner(r uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (
    select 1 from public.room_members where room_id = r and user_id = auth.uid() and role = 'owner');
$$;

-- 본문의 멘션 표기: @[이름](사용자 id) / @[모두](all)
create table public.messages (
  id            uuid primary key default gen_random_uuid(),
  room_id       uuid not null references public.rooms(id) on delete cascade,
  sender_id     uuid references public.profiles(id) on delete set null default auth.uid(),
  parent_id     uuid references public.messages(id) on delete cascade,   -- 답장 스레드
  body          text not null default '' check (char_length(body) <= 4000),
  file_path     text,
  file_name     text,
  file_type     text,
  file_size     bigint,
  reply_count   int not null default 0,
  last_reply_at timestamptz,
  edited_at     timestamptz,
  created_at    timestamptz not null default now(),
  check (body <> '' or file_path is not null)
);
create index on public.messages (room_id, created_at desc);
create index on public.messages (parent_id, created_at);

create table public.reactions (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  room_id    uuid not null references public.rooms(id) on delete cascade,
  emoji      text not null check (char_length(emoji) <= 16),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, emoji)
);
create index on public.reactions (room_id);

create table public.notices (
  id         uuid primary key default gen_random_uuid(),
  room_id    uuid not null references public.rooms(id) on delete cascade,
  author_id  uuid references public.profiles(id) on delete set null default auth.uid(),
  title      text not null check (char_length(title) between 1 and 100),
  body       text not null default '' check (char_length(body) <= 4000),
  created_at timestamptz not null default now()
);
create index on public.notices (room_id, created_at desc);

create table public.notice_reads (
  notice_id uuid not null references public.notices(id) on delete cascade,
  user_id   uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  read_at   timestamptz not null default now(),
  primary key (notice_id, user_id)
);

create table public.polls (
  id         uuid primary key default gen_random_uuid(),
  room_id    uuid not null references public.rooms(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  question   text not null check (char_length(question) between 1 and 200),
  multiple   boolean not null default false,
  closes_at  timestamptz,
  closed     boolean not null default false,
  created_at timestamptz not null default now()
);
create table public.poll_options (
  id       uuid primary key default gen_random_uuid(),
  poll_id  uuid not null references public.polls(id) on delete cascade,
  label    text not null check (char_length(label) between 1 and 100),
  position int not null default 0
);
create table public.poll_votes (
  poll_id   uuid not null references public.polls(id) on delete cascade,
  option_id uuid not null references public.poll_options(id) on delete cascade,
  user_id   uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  primary key (option_id, user_id)
);
create index on public.poll_votes (poll_id);

-- ───────────────────────── 업무 ─────────────────────────
-- 단계: todo(할 일) → doing(진행 중) → review(검토 요청) → done(완료)
create table public.tasks (
  id                uuid primary key default gen_random_uuid(),
  room_id           uuid references public.rooms(id) on delete cascade,  -- 비어 있으면 개인 업무
  title             text not null check (char_length(title) between 1 and 120),
  description       text not null default '' check (char_length(description) <= 4000),
  status            text not null default 'todo' check (status in ('todo','doing','review','done')),
  priority          text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  assignee_id       uuid references public.profiles(id) on delete set null,
  created_by        uuid references public.profiles(id) on delete set null default auth.uid(),
  due_at            timestamptz,
  source_message_id uuid references public.messages(id) on delete set null,
  completed_at      timestamptz,
  due_reminded_at   timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index on public.tasks (room_id, status);
create index on public.tasks (assignee_id, status);

create table public.task_comments (
  id         uuid primary key default gen_random_uuid(),
  task_id    uuid not null references public.tasks(id) on delete cascade,
  author_id  uuid references public.profiles(id) on delete set null default auth.uid(),
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index on public.task_comments (task_id, created_at);

create table public.task_activity (
  id         bigint generated always as identity primary key,
  task_id    uuid not null references public.tasks(id) on delete cascade,
  actor_id   uuid references public.profiles(id) on delete set null,
  kind       text not null,
  detail     text,
  created_at timestamptz not null default now()
);
create index on public.task_activity (task_id, created_at);

create function public.can_see_task(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tasks k where k.id = t and public.is_approved() and (
      (k.room_id is not null and public.is_member(k.room_id))
      or (k.room_id is null and auth.uid() in (k.created_by, k.assignee_id))));
$$;

-- ───────────────────────── 일정 ─────────────────────────
create table public.events (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid references public.rooms(id) on delete cascade,  -- 비어 있으면 개인 일정
  created_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  title       text not null check (char_length(title) between 1 and 100),
  description text not null default '' check (char_length(description) <= 2000),
  location    text check (char_length(location) <= 100),
  starts_at   timestamptz not null,
  ends_at     timestamptz,
  reminded_at timestamptz,
  created_at  timestamptz not null default now()
);
create index on public.events (starts_at);

create table public.event_rsvps (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id  uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  status   text not null check (status in ('yes','maybe','no')),
  primary key (event_id, user_id)
);

create function public.can_see_event(e uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.events v where v.id = e and public.is_approved() and (
      (v.room_id is not null and public.is_member(v.room_id))
      or (v.room_id is null and v.created_by = auth.uid())));
$$;

-- ───────────────────────── 점심 모임 ─────────────────────────
create table public.lunch_groups (
  id            uuid primary key default gen_random_uuid(),
  created_by    uuid references public.profiles(id) on delete cascade default auth.uid(),
  place_name    text not null check (char_length(place_name) between 1 and 100),
  place_id      text,       -- 카카오 장소 id
  place_address text,
  place_url     text,
  note          text not null default '' check (char_length(note) <= 300),
  meet_at       timestamptz not null,
  max_members   int check (max_members between 2 and 20),  -- 비우면 인원 제한 없음
  created_at    timestamptz not null default now()
);
create table public.lunch_members (
  group_id  uuid not null references public.lunch_groups(id) on delete cascade,
  user_id   uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- ───────────────────────── 알림 ─────────────────────────
create table public.notifications (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  actor_id   uuid references public.profiles(id) on delete set null,
  type       text not null,
  title      text not null,
  body       text not null default '',
  link       text,          -- 앱 안 주소 (#/room/.., #/task/..)
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index on public.notifications (user_id, created_at desc);

create table public.push_subscriptions (
  endpoint   text primary key check (endpoint like 'https://%' and char_length(endpoint) <= 1000),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions (user_id);

-- 푸시 서버 주소와 VAPID 키. 앱에서는 읽을 수 없다
create table public.push_config (
  id            int primary key default 1 check (id = 1),
  url           text not null,
  vapid_public  text not null,
  vapid_private text not null,
  subject       text not null,
  secret        text not null default encode(extensions.gen_random_bytes(24), 'hex')  -- 서버 함수 호출 확인용
);

-- 여러 사람에게 한 번에 푸시 (실패해도 원래 저장은 그대로)
create function public.send_push(p_users uuid[], p_title text, p_body text, p_link text) returns void
language plpgsql security definer set search_path = '' as $$
declare cfg public.push_config; subs jsonb;
begin
  select * into cfg from public.push_config where id = 1;
  if not found then return; end if;
  select jsonb_agg(jsonb_build_object('endpoint', s.endpoint,
           'keys', jsonb_build_object('p256dh', s.p256dh, 'auth', s.auth)))
    into subs
    from public.push_subscriptions s join public.profiles p on p.id = s.user_id
   where s.user_id = any(p_users) and p.status = 'approved';
  if subs is null then return; end if;
  perform net.http_post(
    url := cfg.url,
    body := jsonb_build_object('subscriptions', subs, 'title', p_title, 'body', left(p_body, 200), 'link', p_link),
    headers := jsonb_build_object('content-type', 'application/json', 'x-push-secret', cfg.secret));
exception when others then
  raise warning 'push failed: %', sqlerrm;
end $$;

-- 알림 한 건 남기기 (본인 행동이나 미승인 사용자에게는 남기지 않음)
create function public.notify(p_user uuid, p_actor uuid, p_type text, p_title text, p_body text, p_link text) returns void
language sql security definer set search_path = '' as $$
  insert into public.notifications (user_id, actor_id, type, title, body, link)
  select p_user, p_actor, p_type, p_title, coalesce(p_body, ''), p_link
  where p_user is not null and p_user is distinct from p_actor
    and exists (select 1 from public.profiles where id = p_user and status = 'approved');
$$;

create function public.on_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.send_push(array[new.user_id], new.title, new.body, new.link);
  return new;
end $$;
create trigger notifications_push after insert on public.notifications
for each row execute function public.on_notification();

create function public.display_name(u uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(name, ''), split_part(email, '@', 1)) from public.profiles where id = u;
$$;

-- 멘션 표기를 사람이 읽는 글로: @[홍길동](id) → @홍길동
create function public.plain_text(t text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(coalesce(t, ''), '@\[([^\]]{1,40})\]\([0-9a-z-]{3,36}\)', '@\1', 'g');
$$;

-- ───────────────────────── 가입·승인 ─────────────────────────
create function public.on_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare is_boss boolean; who text;
begin
  is_boss := exists (select 1 from public.admin_emails where lower(email) = lower(new.email));
  who := coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name',
                  split_part(new.email, '@', 1));
  insert into public.profiles (id, email, name, avatar_url, status, role, approved_at)
  values (new.id, new.email, left(who, 40), new.raw_user_meta_data ->> 'avatar_url',
          case when is_boss then 'approved' else 'pending' end,
          case when is_boss then 'admin' else 'member' end,
          case when is_boss then now() end);
  if not is_boss then
    perform public.notify(p.id, null, 'signup', '가입 승인 요청', who || '님(' || new.email || ')이 승인을 기다려요.', '#/admin')
       from public.profiles p where p.role = 'admin' and p.status = 'approved';
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.on_signup();

-- 허용한 메일 도메인(학교 계정)이 아니면 계정 자체를 만들지 않는다
create table public.allowed_domains (domain text primary key);
alter table public.allowed_domains enable row level security;
create function public.check_signup_domain() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.allowed_domains d
                 where lower(split_part(coalesce(new.email, ''), '@', 2)) = lower(d.domain)) then
    raise exception 'ITC_DOMAIN_NOT_ALLOWED' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger before_auth_user_created before insert on auth.users
for each row execute function public.check_signup_domain();

create function public.set_member_status(p_user uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '관리자만 할 수 있어요.'; end if;
  if p_status not in ('pending','approved','rejected','suspended') then raise exception 'bad status'; end if;
  if p_user = auth.uid() then raise exception '내 상태는 바꿀 수 없어요.'; end if;
  update public.profiles
     set status = p_status,
         approved_at = case when p_status = 'approved' then now() else approved_at end,
         approved_by = case when p_status = 'approved' then auth.uid() else approved_by end
   where id = p_user;
  if p_status = 'approved' then
    perform public.notify(p_user, auth.uid(), 'approved', 'ITC CONNECT', '가입이 승인됐어요. 이제 사용할 수 있어요.', '#/');
  end if;
end $$;

create function public.set_member_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '관리자만 할 수 있어요.'; end if;
  if p_role not in ('member','admin') then raise exception 'bad role'; end if;
  if p_user = auth.uid() then raise exception '내 권한은 바꿀 수 없어요.'; end if;
  update public.profiles set role = p_role where id = p_user;
end $$;

-- ───────────────────────── 대화방 함수 ─────────────────────────
create function public.create_room(p_name text, p_description text, p_public boolean, p_members uuid[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  if not public.is_approved() then raise exception '승인된 사용자만 쓸 수 있어요.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception '방 이름을 적어 주세요.'; end if;
  insert into public.rooms (kind, name, description, is_public, created_by)
  values ('group', trim(p_name), nullif(trim(p_description), ''), p_public, auth.uid()) returning id into r;
  insert into public.room_members (room_id, user_id, role) values (r, auth.uid(), 'owner');
  insert into public.room_members (room_id, user_id)
  select r, p.id from public.profiles p
   where p.id = any(coalesce(p_members, '{}')) and p.id <> auth.uid() and p.status = 'approved'
  on conflict do nothing;
  perform public.notify(m.user_id, auth.uid(), 'room_invite', '새 대화방',
                        public.display_name(auth.uid()) || '님이 ''' || trim(p_name) || ''' 방에 초대했어요.', '#/room/' || r)
     from public.room_members m where m.room_id = r;
  return r;
end $$;

create function public.open_dm(p_user uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare k text; r uuid;
begin
  if not public.is_approved() then raise exception '승인된 사용자만 쓸 수 있어요.'; end if;
  if p_user = auth.uid() or not exists (select 1 from public.profiles where id = p_user and status = 'approved') then
    raise exception '대화할 수 없는 사용자예요.';
  end if;
  k := least(auth.uid()::text, p_user::text) || ':' || greatest(auth.uid()::text, p_user::text);
  select id into r from public.rooms where dm_key = k;
  if r is null then
    insert into public.rooms (kind, is_public, created_by, dm_key) values ('dm', false, auth.uid(), k) returning id into r;
    insert into public.room_members (room_id, user_id) values (r, auth.uid()), (r, p_user);
  else
    insert into public.room_members (room_id, user_id) values (r, auth.uid()), (r, p_user) on conflict do nothing;
  end if;
  return r;
end $$;

create function public.join_room(p_room uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_approved() then raise exception '승인된 사용자만 쓸 수 있어요.'; end if;
  if not exists (select 1 from public.rooms where id = p_room and kind = 'group' and is_public) then
    raise exception '공개방만 직접 들어갈 수 있어요.';
  end if;
  insert into public.room_members (room_id, user_id) values (p_room, auth.uid()) on conflict do nothing;
end $$;

create function public.add_members(p_room uuid, p_users uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.rooms; rec record;
begin
  if not public.is_member(p_room) then raise exception '방 멤버만 초대할 수 있어요.'; end if;
  select * into r from public.rooms where id = p_room and kind = 'group';
  if not found then raise exception '1:1 대화에는 초대할 수 없어요.'; end if;
  -- 비공개방은 방장(또는 관리자)만 초대한다
  if not r.is_public and not public.is_room_owner(p_room) and not public.is_admin() then
    raise exception '비공개방은 방장만 초대할 수 있어요.';
  end if;
  for rec in
    insert into public.room_members (room_id, user_id)
    select p_room, p.id from public.profiles p where p.id = any(p_users) and p.status = 'approved'
    on conflict do nothing returning user_id
  loop
    perform public.notify(rec.user_id, auth.uid(), 'room_invite', '새 대화방',
              public.display_name(auth.uid()) || '님이 ''' || r.name || ''' 방에 초대했어요.', '#/room/' || p_room);
  end loop;
end $$;

create function public.mark_read(p_room uuid) returns void
language sql security definer set search_path = '' as $$
  update public.room_members set last_read_at = now() where room_id = p_room and user_id = auth.uid();
$$;

-- 내 대화방 목록 (안 읽은 수, 1:1 상대 포함)
create function public.my_rooms() returns table (
  id uuid, kind text, name text, description text, is_public boolean,
  last_message_at timestamptz, last_message_preview text, unread int, muted boolean,
  member_count int, dm_user jsonb, my_role text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.kind, r.name, r.description, r.is_public, r.last_message_at, r.last_message_preview,
         (select count(*)::int from public.messages m
           where m.room_id = r.id and m.parent_id is null and m.created_at > me.last_read_at
             and m.sender_id is distinct from auth.uid()),
         me.muted,
         (select count(*)::int from public.room_members x where x.room_id = r.id),
         case when r.kind = 'dm' then (
           select jsonb_build_object('id', p.id, 'name', p.name, 'avatar_url', p.avatar_url, 'department', p.department)
             from public.room_members o join public.profiles p on p.id = o.user_id
            where o.room_id = r.id and o.user_id <> auth.uid() limit 1) end,
         me.role
    from public.room_members me join public.rooms r on r.id = me.room_id
   where me.user_id = auth.uid() and public.is_approved()
   order by coalesce(r.last_message_at, r.created_at) desc;
$$;

-- 앱 아이콘 숫자
create function public.unread_summary() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'notifications', (select count(*) from public.notifications where user_id = auth.uid() and read_at is null),
    'chats', (select coalesce(sum(u.unread), 0) from public.my_rooms() u where not u.muted));
$$;

create function public.search_messages(p_query text, p_room uuid default null) returns table (
  id uuid, room_id uuid, room_name text, parent_id uuid, body text, sender_name text, created_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select m.id, m.room_id, r.name, m.parent_id, m.body, p.name, m.created_at
    from public.messages m
    join public.rooms r on r.id = m.room_id
    left join public.profiles p on p.id = m.sender_id
   where (p_room is null or m.room_id = p_room)
     and char_length(trim(p_query)) >= 2
     and public.plain_text(m.body) ilike '%' || trim(p_query) || '%'
   order by m.created_at desc limit 50;
$$;

-- ───────────────────────── 메시지 트리거 ─────────────────────────
create function public.before_message() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.sender_id := auth.uid();
    new.reply_count := 0; new.last_reply_at := null; new.edited_at := null;
    if new.parent_id is not null and not exists (
      select 1 from public.messages where id = new.parent_id and room_id = new.room_id and parent_id is null) then
      raise exception '답장할 메시지를 찾을 수 없어요.';
    end if;
  elsif new.body is distinct from old.body then
    new.edited_at := now();
  end if;
  return new;
end $$;
create trigger messages_before before insert or update on public.messages
for each row execute function public.before_message();

create function public.after_message() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.rooms; who text; preview text; link text;
  mentioned uuid[]; everyone boolean; parent public.messages; targets uuid[];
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

  -- 멘션 대상 (방 멤버만)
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
    -- 스레드: 원글 작성자와 이전 답장자에게 (멘션으로 이미 알린 사람 제외)
    select coalesce(array_agg(distinct x), '{}') into targets from (
      select parent.sender_id x
      union select sender_id from public.messages where parent_id = new.parent_id
    ) t where x is not null and x <> new.sender_id and not (x = any(mentioned));
    perform public.notify(u, new.sender_id, 'reply',
              who || '님이 스레드에 답장했어요', preview, link) from unnest(targets) u;
  else
    -- 일반 메시지: 알림함에는 남기지 않고 푸시만 (알림 끈 방·멘션 받은 사람 제외)
    select coalesce(array_agg(m.user_id), '{}') into targets
      from public.room_members m
     where m.room_id = new.room_id and m.user_id <> new.sender_id and not m.muted
       and not (m.user_id = any(mentioned));
    targets := public.awake_users(targets);  -- 업무 시간 외 알림 끄기 (v2.11, 파일 아래쪽 정의)
    if cardinality(targets) > 0 then
      perform public.send_push(targets,
        case when r.kind = 'dm' then who else r.name end,
        case when r.kind = 'dm' then preview else who || ': ' || preview end, link);
    end if;
  end if;
  return new;
end $$;
create trigger messages_after after insert on public.messages
for each row execute function public.after_message();

create function public.after_message_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.parent_id is not null then
    update public.messages set reply_count = greatest(reply_count - 1, 0) where id = old.parent_id;
  end if;
  return old;
end $$;
create trigger messages_after_delete after delete on public.messages
for each row execute function public.after_message_delete();

-- ───────────────────────── 공지·투표 알림 ─────────────────────────
create function public.after_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify(m.user_id, new.author_id, 'notice',
            '공지 · ' || (select name from public.rooms where id = new.room_id), new.title,
            '#/room/' || new.room_id || '/notices')
     from public.room_members m where m.room_id = new.room_id;
  return new;
end $$;
create trigger notices_after after insert on public.notices
for each row execute function public.after_notice();

create function public.after_poll() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify(m.user_id, new.created_by, 'poll',
            '투표 · ' || (select name from public.rooms where id = new.room_id), new.question,
            '#/room/' || new.room_id || '/polls')
     from public.room_members m where m.room_id = new.room_id;
  return new;
end $$;
create trigger polls_after after insert on public.polls
for each row execute function public.after_poll();

create function public.create_poll(p_room uuid, p_question text, p_options text[], p_multiple boolean, p_closes_at timestamptz)
returns uuid language plpgsql security definer set search_path = '' as $$
declare p uuid;
begin
  if not public.is_member(p_room) then raise exception '방 멤버만 투표를 만들 수 있어요.'; end if;
  if (select count(*) from unnest(p_options) o where trim(o) <> '') < 2 then raise exception '선택지를 두 개 이상 적어 주세요.'; end if;
  insert into public.polls (room_id, created_by, question, multiple, closes_at)
  values (p_room, auth.uid(), trim(p_question), p_multiple, p_closes_at) returning id into p;
  insert into public.poll_options (poll_id, label, position)
  select p, trim(o), n from unnest(p_options) with ordinality as t(o, n) where trim(o) <> '';
  return p;
end $$;

create function public.vote_poll(p_poll uuid, p_options uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare pl public.polls;
begin
  select * into pl from public.polls where id = p_poll;
  if pl is null or not public.is_member(pl.room_id) then raise exception '투표할 수 없어요.'; end if;
  if pl.closed or (pl.closes_at is not null and pl.closes_at < now()) then raise exception '마감된 투표예요.'; end if;
  if not pl.multiple and cardinality(p_options) > 1 then raise exception '하나만 고를 수 있어요.'; end if;
  delete from public.poll_votes where poll_id = p_poll and user_id = auth.uid();
  insert into public.poll_votes (poll_id, option_id, user_id)
  select p_poll, o.id, auth.uid() from public.poll_options o where o.poll_id = p_poll and o.id = any(p_options);
end $$;

-- ───────────────────────── 업무 트리거 ─────────────────────────
create function public.task_status_label(s text) returns text
language sql immutable set search_path = '' as $$
  select case s when 'todo' then '할 일' when 'doing' then '진행 중' when 'review' then '검토 요청' when 'done' then '완료' else s end;
$$;

create function public.before_task() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  else
    new.created_by := old.created_by;
    new.room_id := old.room_id;
  end if;
  if new.assignee_id is not null and new.room_id is not null and not exists (
    select 1 from public.room_members where room_id = new.room_id and user_id = new.assignee_id) then
    raise exception '담당자는 이 방의 멤버여야 해요.';
  end if;
  if new.status = 'done' and (tg_op = 'INSERT' or old.status <> 'done') then new.completed_at := now(); end if;
  if new.status <> 'done' then new.completed_at := null; end if;
  if tg_op = 'UPDATE' and new.due_at is distinct from old.due_at then new.due_reminded_at := null; end if;
  new.updated_at := now();
  return new;
end $$;
create trigger tasks_before before insert or update on public.tasks
for each row execute function public.before_task();

create function public.after_task() returns trigger
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); who text; link text := '#/task/' || new.id;
begin
  who := coalesce(public.display_name(actor), '누군가');
  if tg_op = 'INSERT' then
    insert into public.task_activity (task_id, actor_id, kind, detail) values (new.id, actor, 'created', new.title);
    perform public.notify(new.assignee_id, actor, 'task_assigned', who || '님이 업무를 맡겼어요', new.title, link);
    return new;
  end if;

  if new.assignee_id is distinct from old.assignee_id then
    insert into public.task_activity (task_id, actor_id, kind, detail)
    values (new.id, actor, 'assigned', coalesce(public.display_name(new.assignee_id), '담당자 없음'));
    perform public.notify(new.assignee_id, actor, 'task_assigned', who || '님이 업무를 맡겼어요', new.title, link);
  end if;
  if new.status <> old.status then
    insert into public.task_activity (task_id, actor_id, kind, detail)
    values (new.id, actor, 'status', public.task_status_label(old.status) || ' → ' || public.task_status_label(new.status));
    if new.status = 'review' then
      perform public.notify(new.created_by, actor, 'task_review', who || '님이 검토를 요청했어요', new.title, link);
    elsif new.status = 'done' then
      perform public.notify(u, actor, 'task_done', who || '님이 업무를 완료했어요', new.title, link)
         from unnest(array[new.created_by, new.assignee_id]) u group by u;
    elsif old.status = 'review' then
      perform public.notify(new.assignee_id, actor, 'task_returned', who || '님이 업무를 다시 돌려보냈어요',
                            new.title || ' (' || public.task_status_label(new.status) || ')', link);
    end if;
  end if;
  if new.due_at is distinct from old.due_at then
    insert into public.task_activity (task_id, actor_id, kind, detail)
    values (new.id, actor, 'due', coalesce(to_char(new.due_at at time zone 'Asia/Seoul', 'MM/DD HH24:MI'), '마감 없음'));
    perform public.notify(new.assignee_id, actor, 'task_due_changed', who || '님이 마감일을 바꿨어요',
                          new.title || ' · ' || coalesce(to_char(new.due_at at time zone 'Asia/Seoul', 'MM/DD HH24:MI'), '마감 없음'), link);
  end if;
  if new.priority <> old.priority then
    insert into public.task_activity (task_id, actor_id, kind, detail) values (new.id, actor, 'priority', new.priority);
  end if;
  return new;
end $$;
create trigger tasks_after after insert or update on public.tasks
for each row execute function public.after_task();

create function public.after_task_comment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; who text; mentioned uuid[];
begin
  select * into t from public.tasks where id = new.task_id;
  who := public.display_name(new.author_id);
  select coalesce(array_agg(distinct (x)[1]::uuid), '{}') into mentioned
    from regexp_matches(new.body, '@\[[^\]]{1,40}\]\(([0-9a-f-]{36})\)', 'g') x;
  perform public.notify(u, new.author_id, 'mention', who || '님이 업무 댓글에서 나를 언급했어요',
                        t.title || ': ' || public.plain_text(new.body), '#/task/' || t.id)
     from unnest(mentioned) u
    where t.room_id is null or exists (select 1 from public.room_members where room_id = t.room_id and user_id = u);
  perform public.notify(u, new.author_id, 'task_comment', who || '님이 업무에 댓글을 남겼어요',
                        t.title || ': ' || public.plain_text(new.body), '#/task/' || t.id)
     from unnest(array[t.created_by, t.assignee_id]) u
    where u is not null and not (u = any(mentioned)) group by u;
  return new;
end $$;
create trigger task_comments_after after insert on public.task_comments
for each row execute function public.after_task_comment();

-- ───────────────────────── 일정·점심 알림 ─────────────────────────
create function public.after_event() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.room_id is not null then
    perform public.notify(m.user_id, new.created_by, 'event',
              '일정 · ' || (select name from public.rooms where id = new.room_id),
              new.title || ' · ' || to_char(new.starts_at at time zone 'Asia/Seoul', 'MM/DD HH24:MI'), '#/calendar/' || new.id)
       from public.room_members m where m.room_id = new.room_id;
  end if;
  return new;
end $$;
create trigger events_after after insert on public.events
for each row execute function public.after_event();

create function public.join_lunch(p_group uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare g public.lunch_groups;
begin
  if not public.is_approved() then raise exception '승인된 사용자만 쓸 수 있어요.'; end if;
  select * into g from public.lunch_groups where id = p_group for update;
  if g is null or g.meet_at < now() then raise exception '지난 모임이에요.'; end if;
  if g.max_members is not null and (select count(*) from public.lunch_members where group_id = p_group) >= g.max_members then
    raise exception '자리가 다 찼어요.';
  end if;
  insert into public.lunch_members (group_id, user_id) values (p_group, auth.uid()) on conflict do nothing;
  perform public.notify(g.created_by, auth.uid(), 'lunch_join',
            public.display_name(auth.uid()) || '님이 점심 모임에 참여해요', g.place_name, '#/lunch');
end $$;

-- 10분마다: 마감 24시간 전 업무, 1시간 안에 시작하는 일정
create function public.run_reminders() returns void
language plpgsql security definer set search_path = '' as $$
declare rec record;
begin
  for rec in
    update public.tasks set due_reminded_at = now()
     where status <> 'done' and assignee_id is not null and due_reminded_at is null
       and due_at between now() and now() + interval '24 hours'
    returning id, title, assignee_id, due_at
  loop
    perform public.notify(rec.assignee_id, null, 'task_due', '마감이 다가와요',
              rec.title || ' · ' || to_char(rec.due_at at time zone 'Asia/Seoul', 'MM/DD HH24:MI'), '#/task/' || rec.id);
  end loop;

  for rec in
    update public.events set reminded_at = now()
     where reminded_at is null and starts_at between now() and now() + interval '60 minutes'
    returning id, title, starts_at, created_by
  loop
    perform public.notify(u, null, 'event_soon', '곧 시작하는 일정',
              rec.title || ' · ' || to_char(rec.starts_at at time zone 'Asia/Seoul', 'HH24:MI'), '#/calendar/' || rec.id)
       from (select r.user_id u from public.event_rsvps r where r.event_id = rec.id and r.status in ('yes','maybe')
             union select rec.created_by) t;
  end loop;
end $$;

create function public.after_lunch_group() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.lunch_members (group_id, user_id) values (new.id, new.created_by) on conflict do nothing;
  return new;
end $$;
create trigger lunch_groups_after after insert on public.lunch_groups
for each row execute function public.after_lunch_group();

select cron.schedule('itc-reminders', '*/10 * * * *', 'select public.run_reminders()');

create function public.save_push(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values (p_endpoint, auth.uid(), p_p256dh, p_auth);
  delete from public.push_subscriptions where endpoint in (
    select endpoint from public.push_subscriptions where user_id = auth.uid() order by created_at desc offset 10);
end $$;

-- ───────────────────────── 권한 ─────────────────────────
revoke all on all tables in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on public.admin_emails, public.push_config, public.allowed_domains from authenticated;
revoke execute on function public.check_signup_domain() from public, anon, authenticated;
revoke insert, update, delete on public.profiles, public.task_activity, public.notifications from authenticated;
grant update (name, department, title, phone_ext) on public.profiles to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant delete on public.notifications to authenticated;
revoke insert, update on public.push_subscriptions from authenticated;
revoke insert, update on public.rooms from authenticated;
grant update (name, description, is_public) on public.rooms to authenticated;
revoke insert, update on public.room_members from authenticated;
grant update (muted) on public.room_members to authenticated;
revoke update on public.messages from authenticated;
grant update (body) on public.messages to authenticated;
revoke insert, update on public.polls, public.poll_options, public.poll_votes from authenticated;
grant update (closed) on public.polls to authenticated;
revoke insert on public.lunch_members from authenticated;
revoke update on public.tasks from authenticated;
grant update (title, description, status, priority, assignee_id, due_at) on public.tasks to authenticated;
-- 푸시 서버 함수(service role)가 설정을 읽고 만료된 기기를 지운다
grant usage on schema public to service_role;
grant select on public.push_config to service_role;
grant select, delete on public.push_subscriptions to service_role;

grant execute on function
  public.is_approved(), public.is_admin(), public.is_member(uuid), public.is_room_owner(uuid),
  public.can_see_task(uuid), public.can_see_event(uuid), public.plain_text(text),
  public.set_member_status(uuid, text), public.set_member_role(uuid, text),
  public.create_room(text, text, boolean, uuid[]), public.open_dm(uuid), public.join_room(uuid),
  public.add_members(uuid, uuid[]), public.mark_read(uuid), public.my_rooms(), public.unread_summary(),
  public.search_messages(text, uuid), public.create_poll(uuid, text, text[], boolean, timestamptz),
  public.vote_poll(uuid, uuid[]), public.join_lunch(uuid), public.save_push(text, text, text),
  public.task_status_label(text)
to authenticated;

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- 사람
create policy read on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin() or (public.is_approved() and status = 'approved'));
create policy edit_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- 대화방
create policy read on public.rooms for select to authenticated
  using (public.is_member(id) or (public.is_approved() and kind = 'group' and is_public));
create policy edit on public.rooms for update to authenticated
  using (kind = 'group' and public.is_room_owner(id)) with check (kind = 'group' and public.is_room_owner(id));
create policy remove on public.rooms for delete to authenticated
  using (kind = 'group' and public.is_room_owner(id));

create policy read on public.room_members for select to authenticated
  using (public.is_member(room_id)
         or (public.is_approved() and exists (select 1 from public.rooms r where r.id = room_id and r.kind = 'group' and r.is_public)));
create policy mute_own on public.room_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy leave on public.room_members for delete to authenticated
  using (user_id = auth.uid() or public.is_room_owner(room_id));

create policy read on public.messages for select to authenticated using (public.is_member(room_id));
create policy send on public.messages for insert to authenticated with check (public.is_member(room_id));
create policy edit_own on public.messages for update to authenticated
  using (sender_id = auth.uid()) with check (sender_id = auth.uid());
create policy remove_own on public.messages for delete to authenticated
  using (sender_id = auth.uid() or public.is_room_owner(room_id));

create policy read on public.reactions for select to authenticated using (public.is_member(room_id));
create policy add on public.reactions for insert to authenticated
  with check (user_id = auth.uid() and public.is_member(room_id)
              and exists (select 1 from public.messages m where m.id = message_id and m.room_id = reactions.room_id));
create policy remove_own on public.reactions for delete to authenticated using (user_id = auth.uid());

create policy read on public.notices for select to authenticated using (public.is_member(room_id));
create policy add on public.notices for insert to authenticated with check (public.is_member(room_id) and author_id = auth.uid());
create policy edit on public.notices for update to authenticated
  using (author_id = auth.uid() or public.is_room_owner(room_id)) with check (public.is_member(room_id));
create policy remove on public.notices for delete to authenticated
  using (author_id = auth.uid() or public.is_room_owner(room_id));

create policy read on public.notice_reads for select to authenticated
  using (exists (select 1 from public.notices n where n.id = notice_id and public.is_member(n.room_id)));
create policy add on public.notice_reads for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.notices n where n.id = notice_id and public.is_member(n.room_id)));

create policy read on public.polls for select to authenticated using (public.is_member(room_id));
create policy close on public.polls for update to authenticated
  using (created_by = auth.uid() or public.is_room_owner(room_id)) with check (public.is_member(room_id));
create policy remove on public.polls for delete to authenticated
  using (created_by = auth.uid() or public.is_room_owner(room_id));
create policy read on public.poll_options for select to authenticated
  using (exists (select 1 from public.polls p where p.id = poll_id and public.is_member(p.room_id)));
create policy read on public.poll_votes for select to authenticated
  using (exists (select 1 from public.polls p where p.id = poll_id and public.is_member(p.room_id)));
create policy remove_own on public.poll_votes for delete to authenticated using (user_id = auth.uid());

-- 업무
create policy read on public.tasks for select to authenticated
  using (public.is_approved() and ((room_id is not null and public.is_member(room_id))
         or (room_id is null and auth.uid() in (created_by, assignee_id))));
create policy add on public.tasks for insert to authenticated
  with check (public.is_approved() and (room_id is null or public.is_member(room_id)));
create policy edit on public.tasks for update to authenticated
  using (public.can_see_task(id)) with check (public.is_approved());
create policy remove on public.tasks for delete to authenticated
  using (created_by = auth.uid() or (room_id is not null and public.is_room_owner(room_id)));

create policy read on public.task_comments for select to authenticated using (public.can_see_task(task_id));
create policy add on public.task_comments for insert to authenticated
  with check (author_id = auth.uid() and public.can_see_task(task_id));
create policy remove_own on public.task_comments for delete to authenticated using (author_id = auth.uid());
create policy read on public.task_activity for select to authenticated using (public.can_see_task(task_id));

-- 일정
create policy read on public.events for select to authenticated
  using (public.is_approved() and ((room_id is not null and public.is_member(room_id))
         or (room_id is null and created_by = auth.uid())));
create policy add on public.events for insert to authenticated
  with check (created_by = auth.uid() and public.is_approved() and (room_id is null or public.is_member(room_id)));
create policy edit on public.events for update to authenticated
  using (created_by = auth.uid()) with check (created_by = auth.uid());
create policy remove on public.events for delete to authenticated
  using (created_by = auth.uid() or (room_id is not null and public.is_room_owner(room_id)));
create policy read on public.event_rsvps for select to authenticated using (public.can_see_event(event_id));
create policy add on public.event_rsvps for insert to authenticated
  with check (user_id = auth.uid() and public.can_see_event(event_id));
create policy edit_own on public.event_rsvps for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy remove_own on public.event_rsvps for delete to authenticated using (user_id = auth.uid());

-- 점심
create policy read on public.lunch_groups for select to authenticated using (public.is_approved());
create policy add on public.lunch_groups for insert to authenticated
  with check (created_by = auth.uid() and public.is_approved());
create policy edit on public.lunch_groups for update to authenticated
  using (created_by = auth.uid()) with check (created_by = auth.uid());
create policy remove on public.lunch_groups for delete to authenticated using (created_by = auth.uid() or public.is_admin());
create policy read on public.lunch_members for select to authenticated using (public.is_approved());
create policy leave on public.lunch_members for delete to authenticated using (user_id = auth.uid());

-- 알림
create policy read_own on public.notifications for select to authenticated using (user_id = auth.uid());
create policy edit_own on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy remove_own on public.notifications for delete to authenticated using (user_id = auth.uid());
create policy read_own on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
create policy remove_own on public.push_subscriptions for delete to authenticated using (user_id = auth.uid());

-- 파일: chat-files/<방 id>/... 는 그 방 멤버만
create function public.is_member_text(r text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_approved() and exists (
    select 1 from public.room_members where room_id::text = r and user_id = auth.uid());
$$;
revoke execute on function public.is_member_text(text) from public, anon;
grant execute on function public.is_member_text(text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('chat-files', 'chat-files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

create policy "chat files read" on storage.objects for select to authenticated
  using (bucket_id = 'chat-files' and public.is_member_text((storage.foldername(name))[1]));
create policy "chat files upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-files' and public.is_member_text((storage.foldername(name))[1]));

-- ───────────────────────── 실시간 ─────────────────────────
alter publication supabase_realtime add table
  public.profiles, public.rooms, public.room_members, public.messages, public.reactions,
  public.notices, public.notice_reads, public.polls, public.poll_votes,
  public.tasks, public.task_comments, public.events, public.event_rsvps,
  public.lunch_groups, public.lunch_members, public.notifications;

-- ───────── 업무 문서: 한 문서에 여러 판(수정본), 고치는 동안 잠금 ─────────
create table public.task_docs (
  id             uuid primary key default gen_random_uuid(),
  task_id        uuid not null references public.tasks(id) on delete cascade,
  title          text not null check (char_length(title) between 1 and 120),
  created_by     uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  latest_version int not null default 0,
  locked_by      uuid references public.profiles(id) on delete set null,
  locked_at      timestamptz
);
create index on public.task_docs (task_id, updated_at desc);

create table public.task_doc_versions (
  id          uuid primary key default gen_random_uuid(),
  doc_id      uuid not null references public.task_docs(id) on delete cascade,
  task_id     uuid not null references public.tasks(id) on delete cascade,
  version     int not null,
  file_path   text not null unique,
  file_name   text not null check (char_length(file_name) between 1 and 200),
  file_type   text not null default 'application/octet-stream',
  file_size   bigint not null check (file_size between 0 and 52428800),
  note        text not null default '' check (char_length(note) <= 500),
  uploaded_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (doc_id, version)
);
create index on public.task_doc_versions (task_id);

create function public.before_task_doc() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.created_by := auth.uid();
  new.latest_version := 0;
  new.locked_by := null;
  new.locked_at := null;
  return new;
end $$;
create trigger before_task_doc before insert on public.task_docs
for each row execute function public.before_task_doc();

-- 판 번호는 서버가 매긴다. 다른 사람이 잠가 둔 문서에는 올릴 수 없다.
create function public.before_doc_version() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d public.task_docs;
begin
  select * into d from public.task_docs where id = new.doc_id for update;
  if not found then raise exception '문서를 찾을 수 없어요.'; end if;
  if d.locked_by is not null and d.locked_by <> auth.uid() then
    raise exception '%님이 고치는 중이라 지금은 올릴 수 없어요.', public.display_name(d.locked_by);
  end if;
  if split_part(new.file_path, '/', 1) <> d.task_id::text then
    raise exception '파일 위치가 올바르지 않아요.';
  end if;
  new.task_id := d.task_id;
  new.version := d.latest_version + 1;
  new.uploaded_by := auth.uid();
  new.created_at := now();
  return new;
end $$;
create trigger before_doc_version before insert on public.task_doc_versions
for each row execute function public.before_doc_version();

create function public.after_doc_version() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d public.task_docs; t public.tasks; who text; body text;
begin
  -- 수정본을 올리면 내가 건 잠금은 풀린다
  update public.task_docs
     set latest_version = new.version, updated_at = now(),
         locked_by = case when locked_by = new.uploaded_by then null else locked_by end,
         locked_at = case when locked_by = new.uploaded_by then null else locked_at end
   where id = new.doc_id returning * into d;
  select * into t from public.tasks where id = new.task_id;
  who := public.display_name(new.uploaded_by);
  body := d.title || ' ' || new.version || '판' || case when new.note <> '' then ' · ' || new.note else '' end;
  insert into public.task_activity (task_id, actor_id, kind, detail)
  values (new.task_id, new.uploaded_by, 'file', body);
  perform public.notify(u, new.uploaded_by, 'task_file',
            who || '님이 ' || case when new.version = 1 then '문서를 올렸어요' else '수정본을 올렸어요' end,
            t.title || ': ' || body, '#/task/' || t.id)
     from unnest(array[t.created_by, t.assignee_id]) u group by u;
  return null;
end $$;
create trigger after_doc_version after insert on public.task_doc_versions
for each row execute function public.after_doc_version();

-- 잠금: "내가 고치는 중" 표시. 업무를 요청한 사람·관리자는 남의 잠금도 풀 수 있다.
create function public.set_doc_lock(p_doc uuid, p_lock boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.task_docs; t public.tasks;
begin
  select * into d from public.task_docs where id = p_doc for update;
  if not found or not public.can_see_task(d.task_id) then raise exception '문서를 찾을 수 없어요.'; end if;
  select * into t from public.tasks where id = d.task_id;
  if p_lock then
    if d.locked_by is not null and d.locked_by <> auth.uid() then
      raise exception '%님이 이미 고치는 중이에요.', public.display_name(d.locked_by);
    end if;
    update public.task_docs set locked_by = auth.uid(), locked_at = now() where id = p_doc;
  else
    if d.locked_by is not null and d.locked_by <> auth.uid()
       and auth.uid() is distinct from t.created_by and not public.is_admin() then
      raise exception '잠근 사람이나 업무를 요청한 사람만 풀 수 있어요.';
    end if;
    update public.task_docs set locked_by = null, locked_at = null where id = p_doc;
  end if;
end $$;

alter table public.task_docs enable row level security;
alter table public.task_doc_versions enable row level security;
create policy see on public.task_docs for select to authenticated using (public.can_see_task(task_id));
create policy add on public.task_docs for insert to authenticated with check (public.can_see_task(task_id));
create policy remove on public.task_docs for delete to authenticated
  using (public.can_see_task(task_id) and (created_by = auth.uid() or public.is_admin()
         or exists (select 1 from public.tasks k where k.id = task_id and k.created_by = auth.uid())));
create policy see on public.task_doc_versions for select to authenticated using (public.can_see_task(task_id));
create policy add on public.task_doc_versions for insert to authenticated
  with check (exists (select 1 from public.task_docs d where d.id = doc_id and public.can_see_task(d.task_id)));

revoke all on public.task_docs, public.task_doc_versions from anon, authenticated;
grant select, insert, delete on public.task_docs to authenticated;
grant select, insert on public.task_doc_versions to authenticated;
revoke execute on function public.before_task_doc(), public.before_doc_version(), public.after_doc_version() from public, anon, authenticated;
revoke execute on function public.set_doc_lock(uuid, boolean) from public, anon;
grant execute on function public.set_doc_lock(uuid, boolean) to authenticated;

-- 파일: task-files/<업무 id>/... 는 그 업무를 볼 수 있는 사람만
create function public.can_see_task_text(t text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tasks k where k.id::text = t and public.can_see_task(k.id));
$$;
revoke execute on function public.can_see_task_text(text) from public, anon;
grant execute on function public.can_see_task_text(text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('task-files', 'task-files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;
create policy "task files read" on storage.objects for select to authenticated
  using (bucket_id = 'task-files' and public.can_see_task_text((storage.foldername(name))[1]));
create policy "task files upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'task-files' and public.can_see_task_text((storage.foldername(name))[1]));

alter publication supabase_realtime add table public.task_docs, public.task_doc_versions;

-- ───────────────────────── 업무 시간 외 알림 (v2.11) ─────────────────────────
-- 한국 시각 08:00~19:00 밖에는 '업무 시간 외 알림 끄기'를 켠 사람에게 대화 푸시를 보내지 않는다.
-- (일반 메시지·멘션·스레드 답장. 메시지와 알림함 기록은 그대로 남는다)
alter table public.profiles add column if not exists quiet_after_hours boolean not null default true;
grant update (quiet_after_hours) on public.profiles to authenticated;

create or replace function public.is_work_hours(t timestamptz default now()) returns boolean
language sql stable set search_path = '' as $$
  select (t at time zone 'Asia/Seoul')::time >= time '08:00' and (t at time zone 'Asia/Seoul')::time < time '19:00';
$$;

create or replace function public.awake_users(p_users uuid[]) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select case when public.is_work_hours() then p_users
    else coalesce((select array_agg(p.id) from public.profiles p where p.id = any(p_users) and not p.quiet_after_hours), '{}') end;
$$;
revoke execute on function public.awake_users(uuid[]) from public, anon, authenticated;

create or replace function public.on_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
declare targets uuid[] := array[new.user_id];
begin
  if new.type in ('mention', 'reply') then targets := public.awake_users(targets); end if;
  if cardinality(targets) > 0 then
    perform public.send_push(targets, new.title, new.body, new.link);
  end if;
  return new;
end $$;
-- after_message: 일반 메시지 푸시 대상(targets)을 보내기 전에 public.awake_users(targets) 로 거른다 (위 정의에 반영)

-- ───────────────────────── 점심 장소 투표 (v2.12) ─────────────────────────
-- 마이그레이션 itc_v2_12_lunch_vote 와 같다: lunch_groups.voting, lunch_candidates, lunch_votes,
-- create_lunch_vote(meet_at, note, cands jsonb) / vote_lunch(group, candidate) / close_lunch_vote(group, candidate?)
-- 후보·표는 함수로만 쓴다(직접 insert 금지). 투표하면 모임에 함께하고, 마감하면 최다 득표 장소로 정하고 알림(lunch_place).
alter table public.lunch_groups add column if not exists voting boolean not null default false;
create table if not exists public.lunch_candidates (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.lunch_groups(id) on delete cascade,
  place_name text not null check (char_length(place_name) between 1 and 100),
  place_id text, place_address text, place_url text, category text,
  created_at timestamptz not null default now()
);
create table if not exists public.lunch_votes (
  group_id uuid not null references public.lunch_groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  candidate_id uuid not null references public.lunch_candidates(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
-- (함수 본문·정책은 Supabase 마이그레이션 기록 itc_v2_12_lunch_vote 참고)

-- ───────────────────────── 업무 세부 할 일 (v2.13) ─────────────────────────
-- task_checklist: 업무를 볼 수 있는 사람이 추가·체크·순서·삭제. 체크한 사람·시각은 서버가 적고(done_by·done_at 직접 수정 불가),
-- 바뀔 때마다 tasks.updated_at 을 갱신한다. (정의 전체: 마이그레이션 itc_v2_13_task_checklist)

-- ───────────────────────── 업무 참조자 (v2.14) ─────────────────────────
-- task_watchers: 참조자는 업무·댓글·문서·체크리스트를 볼 수 있고 댓글만 쓸 수 있다(can_view_task).
-- 검토 요청·완료·단계 변경·댓글·문서 알림을 받는다. (정의 전체: 마이그레이션 itc_v2_14_task_watchers)

-- ───────────────────────── 부서 참조·관리자 부서 변경 (v2.15) ─────────────────────────
-- set_member_department(p_user, p_department): 관리자만. task_watch_depts(task_id, department): 부서명으로 연결,
-- can_view_task·task_watcher_ids 가 그 부서(profiles.department 일치) 사람을 포함. (정의 전체: 마이그레이션 itc_v2_15_dept_watch)

-- ───────────────────────── 일정 수정 (v2.16) ─────────────────────────
-- events edit 정책: 등록한 사람만, 옮기는 방은 내가 멤버인 방만. before_event_update: id·등록자 보호, 시작 시각이 바뀌면 reminded_at 초기화.
-- (정의 전체: 마이그레이션 itc_v2_16_event_edit)

-- ───────────────────────── 부재·휴가 상태 (v2.17) ─────────────────────────
-- profiles.away_kind('brief' 잠시 자리 비움 | vacation | out | trip | training | remote | sick), away_from·away_until(date, 포함), away_note(≤60).
-- 본인만 수정(edit_own 정책 + 열 권한). 표시는 클라이언트가 오늘(서울) 기준으로 판단. (마이그레이션 itc_v2_17_away_status, itc_v2_17b_away_period)

-- v2.18 빈 방 자동 삭제 (migration itc_v2_18_drop_empty_rooms)
-- room_members AFTER DELETE 트리거 drop_empty_room(): 남은 멤버가 0명이면 rooms 행 삭제
-- (메시지·반응·공지·투표·업무·일정은 FK on delete cascade로 함께 지워짐)
