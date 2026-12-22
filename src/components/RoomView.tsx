import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { supabase, errText } from '../supabase';
import { useStore } from '../store';
import { go } from '../router';
import type { Message, Notice, Profile, Reaction } from '../types';
import { Avatar, AwayTag, Body, Empty, Icon, MentionInput, Modal, Spinner, useMentionText } from '../ui';
import { awayOf, clock, dayLabel, displayName, fileSize, guessWhen, isImage, isWorkHours, MENTION_RE, plainText, sameDay, seoulDate, shortTime } from '../util';
import { downloadFile, uploadToRoom, useFileUrl } from '../files';
import { roomTitle } from '../pages/ChatPage';
import { EventForm, type EventPrefill } from '../pages/CalendarPage';
import { NoticesPanel, PollsPanel, MembersPanel } from './RoomPanels';

const EMOJIS = ['👍', '❤️', '😂', '😮', '🙏', '✅'];
type Tab = 'chat' | 'notices' | 'polls' | 'members';

export default function RoomView({ roomId, sub, subId }: { roomId: string; sub?: string; subId?: string }) {
  const { rooms, roomsReady, person, activeRoom, reloadRooms } = useStore();
  const room = rooms.find((r) => r.id === roomId);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const tab: Tab = sub === 'notices' || sub === 'polls' || sub === 'members' ? sub : 'chat';
  const threadId = sub === 'thread' ? subId : undefined;
  const focusId = sub === 'm' ? subId : undefined;

  // 일정의 '원본 대화 보기': 답장이면 그 스레드로 연다
  useEffect(() => {
    if (!focusId) return;
    supabase
      .from('messages')
      .select('parent_id')
      .eq('id', focusId)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.parent_id) go(`room/${roomId}/thread/${data.parent_id}`);
      });
  }, [focusId, roomId]);

  const loadMembers = useCallback(async () => {
    const { data } = await supabase.from('room_members').select('user_id').eq('room_id', roomId);
    setMemberIds((data ?? []).map((m: { user_id: string }) => m.user_id));
  }, [roomId]);

  useEffect(() => {
    loadMembers();
    const ch = supabase
      .channel('members-' + roomId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'room_members', filter: `room_id=eq.${roomId}` }, loadMembers)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [roomId, loadMembers]);

  // 이 방을 보는 동안은 안 읽음으로 세지 않는다
  useEffect(() => {
    activeRoom.current = roomId;
    return () => {
      activeRoom.current = null;
    };
  }, [roomId, activeRoom]);

  const members = useMemo(() => memberIds.map((id) => person(id)).filter(Boolean) as Profile[], [memberIds, person]);

  if (!room) {
    if (!roomsReady) return <Spinner />;
    return <NotJoined roomId={roomId} onJoined={reloadRooms} />;
  }

  const setTab = (t: Tab) => go('room/' + roomId + (t === 'chat' ? '' : '/' + t));
  const TABS: [Tab, string, string][] = [
    ['chat', 'chat', '대화'],
    ['notices', 'megaphone', '공지'],
    ['polls', 'poll', '투표'],
    ['members', 'people', `멤버 ${room.member_count}`],
  ];

  return (
    <div className="room">
      <header className="room-head">
        <button type="button" className="icon-btn only-mobile" onClick={() => go('')} aria-label="대화 목록">
          <Icon name="back" />
        </button>
        <div className="grow min0">
          <h2 className="ellipsis">
            {room.kind === 'group' && !room.is_public && <Icon name="lock" size={15} />} {roomTitle(room)}
          </h2>
          {room.kind === 'dm' ? (
            <small className="muted">
              {room.dm_user?.department} <AwayTag p={person(room.dm_user?.id)} />
            </small>
          ) : (
            room.description && <small className="muted ellipsis">{room.description}</small>
          )}
        </div>
      </header>
      {room.kind === 'group' ? (
        <nav className="room-tabs" role="tablist">
          {TABS.map(([t, icon, label]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              <Icon name={icon} size={16} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      ) : null}
      <div className="room-body">
        {tab === 'chat' && (
          <div className={'chat-area' + (threadId ? ' with-thread' : '')}>
            <Messages roomId={roomId} isGroup={room.kind === 'group'} members={members} focusId={focusId} />
            {threadId && <Thread roomId={roomId} parentId={threadId} isGroup={room.kind === 'group'} members={members} />}
          </div>
        )}
        {tab === 'notices' && <NoticesPanel roomId={roomId} memberCount={memberIds.length} members={members} />}
        {tab === 'polls' && <PollsPanel roomId={roomId} memberCount={memberIds.length} />}
        {tab === 'members' && <MembersPanel room={room} members={members} />}
      </div>
    </div>
  );
}

/** 1:1 대화 상대가 부재 중이면 입력창 위에 안내 */
function AwayBanner({ roomId }: { roomId: string }) {
  const { rooms, person } = useStore();
  const other = person(rooms.find((r) => r.id === roomId)?.dm_user?.id);
  const a = awayOf(other);
  if (!a || !other) return null;
  return (
    <p className="away-banner">
      <Icon name={a.icon} size={15} /> {displayName(other)}님은 지금 <b>{a.label}</b>
      {a.period && ` (${a.period})`}
      {a.kind === 'brief' ? ' 중이에요. 답이 조금 늦을 수 있어요.' : ' 중이에요. 메시지를 남겨 두면 돌아와서 확인해요.'}
      {other.away_note && <small className="block muted">메모: {other.away_note}</small>}
    </p>
  );
}

function NotJoined({ roomId, onJoined }: { roomId: string; onJoined: () => Promise<void> }) {
  const [info, setInfo] = useState<{ name: string; is_public: boolean } | null | undefined>(undefined);
  useEffect(() => {
    supabase
      .from('rooms')
      .select('name, is_public')
      .eq('id', roomId)
      .maybeSingle()
      .then(({ data }) => setInfo(data));
  }, [roomId]);
  if (info === undefined) return <Spinner />;
  if (!info)
    return (
      <Empty icon="lock" title="들어갈 수 없는 방이에요">
        초대받지 않았거나 삭제된 방이에요.
      </Empty>
    );
  return (
    <Empty icon="chat" title={info.name}>
      <p>아직 참여하지 않은 공개방이에요.</p>
      <button
        type="button"
        className="primary"
        onClick={async () => {
          await supabase.rpc('join_room', { p_room: roomId });
          await onJoined();
        }}
      >
        참여하기
      </button>
    </Empty>
  );
}

// ── 메시지 목록 ─────────────────────────────────────
function useReactions(roomId: string) {
  const [list, setList] = useState<Reaction[]>([]);
  const load = useCallback(async () => {
    const { data } = await supabase.from('reactions').select('message_id, user_id, emoji').eq('room_id', roomId);
    setList((data as Reaction[]) ?? []);
  }, [roomId]);
  useEffect(() => {
    load();
    const ch = supabase
      .channel('reactions-' + roomId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reactions', filter: `room_id=eq.${roomId}` }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [roomId, load]);
  return useMemo(() => {
    const m = new Map<string, Reaction[]>();
    list.forEach((r) => m.set(r.message_id, [...(m.get(r.message_id) ?? []), r]));
    return m;
  }, [list]);
}

const PAGE = 60;

function Messages({ roomId, isGroup, members, focusId }: { roomId: string; isGroup: boolean; members: Profile[]; focusId?: string }) {
  const { me, reloadRooms } = useStore();
  const [msgs, setMsgs] = useState<Message[] | null>(null);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const reactions = useReactions(roomId);

  const markRead = useCallback(async () => {
    if (document.visibilityState !== 'visible') return;
    await supabase.rpc('mark_read', { p_room: roomId });
    reloadRooms();
  }, [roomId, reloadRooms]);

  useEffect(() => {
    let live = true;
    supabase
      .from('messages')
      .select('*')
      .eq('room_id', roomId)
      .is('parent_id', null)
      .order('created_at', { ascending: false })
      .limit(PAGE)
      .then(({ data, error }) => {
        if (!live) return;
        if (error) return setErr(errText(error));
        setMsgs(((data as Message[]) ?? []).reverse());
        setMore((data?.length ?? 0) === PAGE);
        markRead();
      });
    // 최신 공지 (아직 안 읽었으면 위에 띄움)
    supabase
      .from('notices')
      .select('*, notice_reads(user_id)')
      .eq('room_id', roomId)
      .order('created_at', { ascending: false })
      .limit(1)
      .then(({ data }) => {
        const n = data?.[0] as (Notice & { notice_reads: { user_id: string }[] }) | undefined;
        if (live && n && !n.notice_reads.some((r) => r.user_id === me.id)) setNotice(n);
      });

    const ch = supabase
      .channel('messages-' + roomId)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `room_id=eq.${roomId}` }, (p) => {
        const m = p.new as Message;
        if (m.parent_id) return;
        setMsgs((old) => (old && !old.some((x) => x.id === m.id) ? [...old, m] : old));
        markRead();
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: `room_id=eq.${roomId}` }, (p) => {
        const m = p.new as Message;
        setMsgs((old) => old?.map((x) => (x.id === m.id ? m : x)) ?? old);
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages', filter: `room_id=eq.${roomId}` }, (p) => {
        const id = (p.old as { id: string }).id;
        setMsgs((old) => old?.filter((x) => x.id !== id) ?? old);
      })
      .subscribe();
    const back = () => document.visibilityState === 'visible' && markRead();
    document.addEventListener('visibilitychange', back);
    return () => {
      live = false;
      supabase.removeChannel(ch);
      document.removeEventListener('visibilitychange', back);
    };
  }, [roomId, me.id, markRead]);

  // 맨 아래에 있을 때만 새 메시지를 따라 내려간다
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [msgs]);

  const loadOlder = async () => {
    if (!msgs?.length) return;
    const el = scroller.current!;
    const h = el.scrollHeight;
    const { data } = await supabase
      .from('messages')
      .select('*')
      .eq('room_id', roomId)
      .is('parent_id', null)
      .lt('created_at', msgs[0].created_at)
      .order('created_at', { ascending: false })
      .limit(PAGE);
    const older = ((data as Message[]) ?? []).reverse();
    setMore(older.length === PAGE);
    stick.current = false;
    setMsgs([...older, ...msgs]);
    requestAnimationFrame(() => (el.scrollTop = el.scrollHeight - h));
  };

  // 특정 메시지로 이동: 안 보이면 이전 메시지를 몇 번까지 더 불러온다
  const tries = useRef(0);
  const focused = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId || !msgs || focused.current === focusId) return;
    const el = document.getElementById('m-' + focusId);
    if (el) {
      focused.current = focusId;
      stick.current = false;
      requestAnimationFrame(() => {
        el.scrollIntoView({ block: 'center' });
        el.classList.add('flash');
        window.setTimeout(() => el.classList.remove('flash'), 2400);
      });
    } else if (more && tries.current < 10) {
      tries.current++;
      loadOlder();
    }
  }, [focusId, msgs, more]); // eslint-disable-line react-hooks/exhaustive-deps

  const appendMine = (m: Message) => {
    stick.current = true;
    setMsgs((old) => (old && !old.some((x) => x.id === m.id) ? [...old, m] : old));
  };

  return (
    <div className="messages-col">
      {notice && (
        <button type="button" className="notice-banner" onClick={() => go(`room/${roomId}/notices`)}>
          <Icon name="megaphone" size={16} />
          <span className="grow ellipsis">
            <strong>공지</strong> {notice.title}
          </span>
          <small>확인하기</small>
        </button>
      )}
      <div
        className="messages"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {err && <p className="error pad">{err}</p>}
        {!msgs && !err && <Spinner />}
        {more && (
          <button type="button" className="link center-block" onClick={loadOlder}>
            이전 메시지 더 보기
          </button>
        )}
        {msgs && msgs.length === 0 && (
          <Empty icon="chat" title="첫 메시지를 남겨 보세요">
            {isGroup ? '@이름 으로 사람을 부르면 그 사람에게 알림이 가요.' : ''}
          </Empty>
        )}
        {msgs?.map((m, i) => {
          const prev = msgs[i - 1];
          const newDay = !prev || !sameDay(new Date(prev.created_at), new Date(m.created_at));
          const grouped =
            !newDay && prev && prev.sender_id === m.sender_id && new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() < 5 * 60 * 1000;
          return (
            <div key={m.id}>
              {newDay && (
                <div className="day-sep">
                  <span>{dayLabel(new Date(m.created_at))}</span>
                </div>
              )}
              <MessageItem
                m={m}
                grouped={!!grouped}
                reactions={reactions.get(m.id) ?? []}
                members={members}
                isGroup={isGroup}
                onThread={() => go(`room/${roomId}/thread/${m.id}`)}
              />
            </div>
          );
        })}
      </div>
      {!isGroup && <AwayBanner roomId={roomId} />}
      <Composer roomId={roomId} isGroup={isGroup} members={members} onSent={appendMine} />
    </div>
  );
}

function MessageItem({
  m,
  grouped,
  reactions,
  members,
  isGroup,
  onThread,
  inThread,
}: {
  m: Message;
  grouped: boolean;
  reactions: Reaction[];
  members: Profile[];
  isGroup: boolean;
  onThread?: () => void;
  inThread?: boolean;
}) {
  const { me, person, rooms, toast } = useStore();
  const sender = person(m.sender_id);
  const mine = m.sender_id === me.id;
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState(false);
  const [ctx, setCtx] = useState<{ x: number; y: number } | null>(null);
  const [toEvent, setToEvent] = useState<EventPrefill | null>(null);

  const openEvent = () => {
    setMenu(false);
    setCtx(null);
    const text = plainText(m.body).trim();
    const first = (text.split('\n').find((l) => l.trim()) ?? '').trim();
    const room = rooms.find((r) => r.id === m.room_id);
    setToEvent({
      title: (first || m.file_name || '대화에서 등록한 일정').slice(0, 100),
      description: [text, `— ${displayName(sender)}, ${dayLabel(new Date(m.created_at))} ${clock(new Date(m.created_at))}`].filter(Boolean).join('\n\n').slice(0, 2000),
      start: guessWhen(text),
      messageId: m.id,
      roomName: room ? roomTitle(room) : '대화방',
    });
  };
  const [editing, setEditing] = useState(false);
  const edit = useMentionText();

  const react = async (emoji: string) => {
    setPicking(false);
    const has = reactions.some((r) => r.user_id === me.id && r.emoji === emoji);
    const q = has
      ? supabase.from('reactions').delete().match({ message_id: m.id, user_id: me.id, emoji })
      : supabase.from('reactions').insert({ message_id: m.id, room_id: m.room_id, emoji });
    const { error } = await q;
    if (error) toast(errText(error));
  };

  const startEdit = () => {
    setMenu(false);
    edit.setText(plainText(m.body));
    edit.setPicked([...m.body.matchAll(MENTION_RE)].map((x) => ({ name: x[1], id: x[2] })));
    setEditing(true);
  };
  const saveEdit = async () => {
    const body = edit.encode();
    if (!body && !m.file_path) return;
    const { error } = await supabase.from('messages').update({ body }).eq('id', m.id);
    if (error) return toast(errText(error));
    setEditing(false);
  };
  const remove = async () => {
    setMenu(false);
    if (!window.confirm('이 메시지를 지울까요? 답장도 함께 지워져요.')) return;
    const { error } = await supabase.from('messages').delete().eq('id', m.id);
    if (error) toast(errText(error));
  };

  const counts = useMemo(() => {
    const c = new Map<string, { n: number; mine: boolean; who: string[] }>();
    reactions.forEach((r) => {
      const x = c.get(r.emoji) ?? { n: 0, mine: false, who: [] };
      x.n++;
      x.mine ||= r.user_id === me.id;
      x.who.push(displayName(person(r.user_id)));
      c.set(r.emoji, x);
    });
    return [...c.entries()];
  }, [reactions, me.id, person]);

  return (
    <div
      className={'msg' + (grouped ? ' grouped' : '') + (mine ? ' mine' : '') + (ctx ? ' ctx-on' : '')}
      id={'m-' + m.id}
      onContextMenu={(e) => {
        // 글자를 고르고 있거나 링크·이미지 위에서는 브라우저 기본 메뉴를 그대로 둔다
        if (toEvent || !e.currentTarget.contains(e.target as Node)) return;
        if (editing || window.getSelection()?.toString() || (e.target as HTMLElement).closest('a, img, input, textarea')) return;
        e.preventDefault();
        setMenu(false);
        setPicking(false);
        setCtx({ x: Math.min(e.clientX, window.innerWidth - 190), y: Math.min(e.clientY, window.innerHeight - 170) });
      }}
    >
      <div className="msg-avatar">{!grouped && <Avatar p={sender} size={36} />}</div>
      <div className="msg-main">
        {!grouped && (
          <div className="msg-meta">
            <strong>{displayName(sender)}</strong>
            {sender?.department && <small className="muted">{sender.department}</small>}
            <time className="muted small" dateTime={m.created_at}>
              {clock(new Date(m.created_at))}
            </time>
          </div>
        )}
        {editing ? (
          <div className="edit-box">
            <MentionInput state={edit} candidates={members.filter((p) => p.id !== me.id)} allowAll={isGroup} onSubmit={saveEdit} autoFocus />
            <div className="row end">
              <button type="button" className="ghost sm" onClick={() => setEditing(false)}>
                취소
              </button>
              <button type="button" className="primary sm" onClick={saveEdit}>
                저장
              </button>
            </div>
          </div>
        ) : (
          <>
            {m.body && (
              <div className="msg-body">
                <Body text={m.body} meId={me.id} />
                {m.edited_at && <small className="muted"> (수정됨)</small>}
              </div>
            )}
            {m.file_path && <Attachment m={m} />}
          </>
        )}
        {counts.length > 0 && (
          <div className="reactions">
            {counts.map(([emoji, x]) => (
              <button key={emoji} type="button" className={'chip' + (x.mine ? ' on' : '')} title={x.who.join(', ')} onClick={() => react(emoji)}>
                {emoji} {x.n}
              </button>
            ))}
          </div>
        )}
        {!inThread && m.reply_count > 0 && (
          <button type="button" className="thread-link" onClick={onThread}>
            <Icon name="reply" size={14} /> 답장 {m.reply_count}개
            {m.last_reply_at && <span className="muted"> · {shortTime(m.last_reply_at)}</span>}
          </button>
        )}
      </div>
      {!editing && (
        <div className="msg-tools" role="toolbar" aria-label="메시지 도구">
          <button type="button" className="icon-btn sm" onClick={() => setPicking(!picking)} aria-label="반응">
            <Icon name="smile" size={16} />
          </button>
          {!inThread && (
            <button type="button" className="icon-btn sm" onClick={onThread} aria-label="답장">
              <Icon name="reply" size={16} />
            </button>
          )}
          <button type="button" className="icon-btn sm" onClick={() => setMenu(!menu)} aria-label="더 보기">
            <Icon name="more" size={16} />
          </button>
          {picking && (
            <div className="pop emoji-pop">
              {EMOJIS.map((e) => (
                <button key={e} type="button" onClick={() => react(e)}>
                  {e}
                </button>
              ))}
            </div>
          )}
          {menu && (
            <div className="pop menu-pop" onMouseLeave={() => setMenu(false)}>
              <button type="button" onClick={openEvent}>
                일정으로 등록
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(plainText(m.body));
                  setMenu(false);
                  toast('복사했어요.');
                }}
              >
                복사
              </button>
              {mine && m.body && (
                <button type="button" onClick={startEdit}>
                  수정
                </button>
              )}
              {mine && (
                <button type="button" className="danger" onClick={remove}>
                  삭제
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {ctx &&
        createPortal(
        <>
          <div className="ctx-veil" onClick={() => setCtx(null)} onContextMenu={(e) => (e.preventDefault(), setCtx(null))} />
          <div className="pop ctx-menu" role="menu" style={{ left: ctx.x, top: ctx.y }} onKeyDown={(e) => e.key === 'Escape' && setCtx(null)}>
            <button type="button" role="menuitem" className="ctx-main" onClick={openEvent} autoFocus>
              <Icon name="calendar" size={16} /> 일정으로 등록
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                navigator.clipboard?.writeText(plainText(m.body));
                setCtx(null);
                toast('복사했어요.');
              }}
            >
              <Icon name="file" size={16} /> 복사
            </button>
            {!inThread && (
              <button type="button" role="menuitem" onClick={() => (setCtx(null), onThread?.())}>
                <Icon name="reply" size={16} /> 답장
              </button>
            )}
            {mine && m.body && (
              <button type="button" role="menuitem" onClick={() => (setCtx(null), startEdit())}>
                <Icon name="edit" size={16} /> 수정
              </button>
            )}
          </div>
        </>,
          document.body,
        )}
      {toEvent && createPortal(<EventForm date={toEvent.start ?? new Date()} prefill={toEvent} onClose={() => setToEvent(null)} />, document.body)}
    </div>
  );
}

function Attachment({ m }: { m: Message }) {
  const url = useFileUrl(isImage(m.file_type) ? m.file_path : null);
  const { toast } = useStore();
  if (isImage(m.file_type))
    return url ? (
      <a href={url} target="_blank" rel="noreferrer" className="msg-image">
        <img src={url} alt={m.file_name ?? ''} loading="lazy" />
      </a>
    ) : (
      <div className="msg-image placeholder" />
    );
  return (
    <button
      type="button"
      className="file-card"
      onClick={() => downloadFile(m.file_path!, m.file_name ?? 'file').catch((e) => toast(errText(e)))}
    >
      <Icon name="file" />
      <span className="grow min0">
        <strong className="ellipsis">{m.file_name}</strong>
        <small className="muted">{fileSize(m.file_size)}</small>
      </span>
      <Icon name="download" size={16} />
    </button>
  );
}

// ── 입력창 ──────────────────────────────────────────
function Composer({
  roomId,
  parentId,
  isGroup,
  members,
  onSent,
  placeholder,
}: {
  roomId: string;
  parentId?: string;
  isGroup: boolean;
  members: Profile[];
  onSent?: (m: Message) => void;
  placeholder?: string;
}) {
  const { me, toast } = useStore();
  const state = useMentionText();
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const insert = async (row: Partial<Message>) => {
    const { data, error } = await supabase
      .from('messages')
      .insert({ room_id: roomId, parent_id: parentId ?? null, ...row })
      .select()
      .single();
    if (error) throw error;
    onSent?.(data as Message);
  };

  // 업무 시간 밖에 보낼 때는 하루 한 번 확인을 받는다
  const [ask, setAsk] = useState<(() => void) | null>(null);
  const guard = (go: () => void) => {
    const key = 'itc-afterhours-ok:' + me.id;
    if (isWorkHours() || localStorage.getItem(key) === seoulDate()) return go();
    setAsk(() => () => {
      localStorage.setItem(key, seoulDate());
      setAsk(null);
      go();
    });
  };

  const send = () => {
    if (!state.encode() || busy) return;
    guard(sendNow);
  };
  const sendNow = async () => {
    const body = state.encode();
    if (!body || busy) return;
    setBusy(true);
    try {
      await insert({ body });
      state.reset();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const sendFiles = (files: FileList | File[]) => {
    const list = Array.from(files);
    guard(() => sendFilesNow(list));
  };
  const sendFilesNow = async (files: File[]) => {
    setBusy(true);
    try {
      for (const f of Array.from(files)) await insert({ body: '', ...(await uploadToRoom(roomId, f)) });
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={'composer' + (drag ? ' drag' : '')}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (e.dataTransfer.files.length) sendFiles(e.dataTransfer.files);
      }}
    >
      <button type="button" className="icon-btn" onClick={() => fileRef.current?.click()} aria-label="파일 첨부" disabled={busy}>
        <Icon name="clip" />
      </button>
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) sendFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <MentionInput
        state={state}
        candidates={members.filter((p) => p.id !== me.id)}
        allowAll={isGroup}
        placeholder={
          placeholder ??
          // 휴대폰에서는 한 줄에 들어가게 짧게
          (isGroup ? (window.matchMedia('(max-width: 760px)').matches ? '메시지 입력 · @로 사람 부르기' : '메시지 입력 · @로 사람 부르기 · Shift+Enter 줄바꿈') : '메시지 입력')
        }
        onSubmit={send}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files);
          if (files.length) {
            e.preventDefault();
            sendFiles(files);
          }
        }}
      />
      <button type="button" className="icon-btn primary" onClick={send} disabled={busy || !state.text.trim()} aria-label="보내기">
        {busy ? <span className="spinner sm" /> : <Icon name="send" />}
      </button>
      {ask && (
        <Modal
          title="업무 시간이 지났어요"
          onClose={() => setAsk(null)}
          footer={
            <>
              <button type="button" className="ghost" onClick={() => setAsk(null)}>
                취소
              </button>
              <button type="button" className="primary" onClick={ask} autoFocus>
                확인하고 보내기
              </button>
            </>
          }
        >
          <p>지금은 업무 시간(08:00~19:00)이 아니에요.</p>
          <p className="muted">
            업무 시간 외 알림을 꺼 둔 분은 알림을 받지 못할 수 있어요. 메시지는 그대로 전달되고, 받는 분이 앱을 열면 볼 수 있어요.
          </p>
          <p className="muted small">확인하면 오늘은 다시 묻지 않아요.</p>
        </Modal>
      )}
    </div>
  );
}

// ── 답장 스레드 ──────────────────────────────────────
function Thread({ roomId, parentId, isGroup, members }: { roomId: string; parentId: string; isGroup: boolean; members: Profile[] }) {
  const [parent, setParent] = useState<Message | null | undefined>(undefined);
  const [replies, setReplies] = useState<Message[]>([]);
  const reactions = useReactions(roomId);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    supabase
      .from('messages')
      .select('*')
      .eq('id', parentId)
      .maybeSingle()
      .then(({ data }) => live && setParent(data as Message | null));
    supabase
      .from('messages')
      .select('*')
      .eq('parent_id', parentId)
      .order('created_at')
      .then(({ data }) => live && setReplies((data as Message[]) ?? []));
    const ch = supabase
      .channel('thread-' + parentId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: `parent_id=eq.${parentId}` }, (p) => {
        if (p.eventType === 'DELETE') return setReplies((old) => old.filter((x) => x.id !== (p.old as { id: string }).id));
        const m = p.new as Message;
        setReplies((old) => (old.some((x) => x.id === m.id) ? old.map((x) => (x.id === m.id ? m : x)) : [...old, m]));
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: `id=eq.${parentId}` }, (p) =>
        setParent(p.new as Message),
      )
      .subscribe();
    return () => {
      live = false;
      supabase.removeChannel(ch);
    };
  }, [parentId]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [replies.length]);

  const close = () => go('room/' + roomId);

  return (
    <aside className="thread">
      <header className="thread-head">
        <h3>스레드</h3>
        <button type="button" className="icon-btn" onClick={close} aria-label="스레드 닫기">
          <Icon name="close" />
        </button>
      </header>
      <div className="thread-body">
        {parent === undefined && <Spinner />}
        {parent === null && <Empty icon="reply" title="지워진 메시지예요" />}
        {parent && (
          <>
            <MessageItem m={parent} grouped={false} reactions={reactions.get(parent.id) ?? []} members={members} isGroup={isGroup} inThread />
            <div className="thread-count">{replies.length > 0 ? `답장 ${replies.length}개` : '아직 답장이 없어요'}</div>
            {replies.map((r, i) => (
              <MessageItem
                key={r.id}
                m={r}
                grouped={i > 0 && replies[i - 1].sender_id === r.sender_id}
                reactions={reactions.get(r.id) ?? []}
                members={members}
                isGroup={isGroup}
                inThread
              />
            ))}
            <div ref={end} />
          </>
        )}
      </div>
      {parent && (
        <Composer
          roomId={roomId}
          parentId={parentId}
          isGroup={isGroup}
          members={members}
          placeholder={window.matchMedia('(max-width: 760px)').matches ? '답장 입력' : '답장 입력 · 원글 작성자에게 알림이 가요'}
          onSent={(m) => setReplies((old) => (old.some((x) => x.id === m.id) ? old : [...old, m]))}
        />
      )}
    </aside>
  );
}
