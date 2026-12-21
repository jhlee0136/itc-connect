import { useEffect, useMemo, useState } from 'react';
import { supabase, errText } from '../supabase';
import { useApprovedPeople, useStore } from '../store';
import { go } from '../router';
import type { RoomRow } from '../types';
import { Avatar, Empty, Icon, Modal, PersonPicker, Spinner } from '../ui';
import { plainText, shortTime } from '../util';
import RoomView from '../components/RoomView';

export default function ChatPage({ route }: { route: string[] }) {
  const roomId = route[0] === 'room' ? route[1] : undefined;
  return (
    <div className={'split' + (roomId ? ' has-detail' : '')}>
      <RoomList activeId={roomId} />
      <section className="detail">
        {roomId ? (
          <RoomView key={roomId} roomId={roomId} sub={route[2]} subId={route[3]} />
        ) : (
          <Empty icon="chat" title="대화방을 골라 주세요">
            왼쪽 목록에서 방을 고르거나 새 대화를 시작하세요.
          </Empty>
        )}
      </section>
    </div>
  );
}

function roomTitle(r: RoomRow) {
  return r.kind === 'dm' ? r.dm_user?.name || '알 수 없음' : r.name;
}

function RoomList({ activeId }: { activeId?: string }) {
  const { rooms, roomsReady, person } = useStore();
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState<null | 'group' | 'dm'>(null);
  const [browse, setBrowse] = useState(false);

  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return rooms.filter((r) => !k || roomTitle(r).toLowerCase().includes(k) || r.dm_user?.department?.toLowerCase().includes(k));
  }, [rooms, q]);

  return (
    <aside className="list-pane">
      <header className="pane-head">
        <h1>대화</h1>
        <div className="row">
          <button type="button" className="icon-btn only-mobile" onClick={() => go('search')} aria-label="통합 검색" title="통합 검색">
            <Icon name="search" />
          </button>
          <button type="button" className="icon-btn" onClick={() => setBrowse(true)} aria-label="공개방 둘러보기" title="공개방 둘러보기">
            <Icon name="people" />
          </button>
          <button type="button" className="icon-btn primary" onClick={() => setCreating('group')} aria-label="새 대화" title="새 대화">
            <Icon name="plus" />
          </button>
        </div>
      </header>
      <label className="search-box pad-x">
        <Icon name="search" size={16} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="방 이름, 사람 찾기" />
      </label>
      <ul className="room-list">
        {!roomsReady && <Spinner />}
        {roomsReady && rooms.length === 0 && (
          <Empty icon="chat" title="아직 대화방이 없어요">
            <button type="button" className="primary sm" onClick={() => setCreating('group')}>
              첫 대화방 만들기
            </button>
          </Empty>
        )}
        {list.map((r) => (
          <li key={r.id}>
            <a href={'#/room/' + r.id} className={'room-row' + (r.id === activeId ? ' on' : '')}>
              {r.kind === 'dm' ? (
                <Avatar p={r.dm_user ? person(r.dm_user.id) ?? { id: r.dm_user.id, name: r.dm_user.name, avatar_url: r.dm_user.avatar_url } : null} size={42} />
              ) : (
                <span className="room-icon" aria-hidden="true">
                  {r.is_public ? '#' : <Icon name="lock" size={18} />}
                </span>
              )}
              <span className="grow min0">
                <span className="row-top">
                  <strong className="ellipsis">{roomTitle(r)}</strong>
                  {r.kind === 'group' && <small className="muted">{r.member_count}</small>}
                  {r.muted && <Icon name="bellOff" size={14} className="muted" />}
                  <time className="muted small push">{shortTime(r.last_message_at)}</time>
                </span>
                <span className="row-bottom">
                  <span className="ellipsis muted">{plainText(r.last_message_preview ?? (r.description || '새 대화방'))}</span>
                  {r.unread > 0 && r.id !== activeId && <b className={'count' + (r.muted ? ' quiet' : '')}>{r.unread > 99 ? '99+' : r.unread}</b>}
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      {creating && <NewRoom kind={creating} onKind={setCreating} onClose={() => setCreating(null)} />}
      {browse && <BrowseRooms onClose={() => setBrowse(false)} />}
    </aside>
  );
}

function NewRoom({ kind, onKind, onClose }: { kind: 'group' | 'dm'; onKind: (k: 'group' | 'dm') => void; onClose: () => void }) {
  const { me, reloadRooms, toast } = useStore();
  const people = useApprovedPeople();
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [isPublic, setPublic] = useState(true);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      let id: string;
      if (kind === 'dm') {
        if (!picked[0]) throw new Error('대화할 사람을 골라 주세요.');
        const { data, error } = await supabase.rpc('open_dm', { p_user: picked[0] });
        if (error) throw error;
        id = data as string;
      } else {
        const { data, error } = await supabase.rpc('create_room', {
          p_name: name,
          p_description: desc,
          p_public: isPublic,
          p_members: picked,
        });
        if (error) throw error;
        id = data as string;
        toast('대화방을 만들었어요.');
      }
      await reloadRooms();
      onClose();
      go('room/' + id);
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="새 대화"
      onClose={onClose}
      footer={
        <>
          {err && <p className="error grow">{err}</p>}
          <button type="button" className="ghost" onClick={onClose}>
            취소
          </button>
          <button type="button" className="primary" disabled={busy || (kind === 'group' ? !name.trim() : !picked[0])} onClick={submit}>
            {kind === 'dm' ? '대화 시작' : '만들기'}
          </button>
        </>
      }
    >
      <div className="seg" role="tablist">
        <button type="button" role="tab" aria-selected={kind === 'group'} className={kind === 'group' ? 'on' : ''} onClick={() => onKind('group')}>
          그룹 대화방
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={kind === 'dm'}
          className={kind === 'dm' ? 'on' : ''}
          onClick={() => {
            onKind('dm');
            setPicked(picked.slice(0, 1));
          }}
        >
          1:1 대화
        </button>
      </div>
      {kind === 'group' && (
        <>
          <label className="field">
            <span>방 이름</span>
            <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="예: 교무처 업무" autoFocus />
          </label>
          <label className="field">
            <span>설명 (선택)</span>
            <input value={desc} maxLength={500} onChange={(e) => setDesc(e.target.value)} placeholder="이 방에서 하는 일" />
          </label>
          <p className="field-label">공개 범위</p>
          <div className="seg" role="radiogroup" aria-label="공개 범위">
            <button type="button" role="radio" aria-checked={isPublic} className={isPublic ? 'on' : ''} onClick={() => setPublic(true)}>
              # 공개방
            </button>
            <button type="button" role="radio" aria-checked={!isPublic} className={!isPublic ? 'on' : ''} onClick={() => setPublic(false)}>
              <Icon name="lock" size={14} /> 비공개방
            </button>
          </div>
          <p className="muted small scope-note">
            {isPublic
              ? '승인된 사용자 누구나 "공개방 둘러보기"에서 찾아 들어올 수 있어요.'
              : '목록에 보이지 않고, 방장이 초대한 사람만 들어올 수 있어요. 초대받으면 바로 대화방 목록에 나타나요.'}
          </p>
          <p className="field-label">함께할 사람 {picked.length > 0 && <b>{picked.length}명</b>}</p>
        </>
      )}
      <PersonPicker people={people} selected={picked} onChange={setPicked} exclude={[me.id]} single={kind === 'dm'} />
    </Modal>
  );
}

function BrowseRooms({ onClose }: { onClose: () => void }) {
  const { rooms, reloadRooms } = useStore();
  const [list, setList] = useState<{ id: string; name: string; description: string | null; members: number }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    supabase
      .from('rooms')
      .select('id, name, description, room_members(count)')
      .eq('kind', 'group')
      .eq('is_public', true)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .then(({ data, error }) => {
        if (error) return setErr(errText(error));
        setList(
          (data ?? []).map((r: { id: string; name: string; description: string | null; room_members: { count: number }[] }) => ({
            id: r.id,
            name: r.name,
            description: r.description,
            members: r.room_members?.[0]?.count ?? 0,
          })),
        );
      });
  }, []);
  const mine = new Set(rooms.map((r) => r.id));
  return (
    <Modal title="공개방 둘러보기" onClose={onClose}>
      {err && <p className="error">{err}</p>}
      {!list && !err && <Spinner />}
      {list && list.length === 0 && <Empty icon="chat" title="공개방이 아직 없어요" />}
      <ul className="plain-list">
        {list?.map((r) => (
          <li key={r.id} className="browse-row">
            <span className="room-icon">#</span>
            <span className="grow min0">
              <strong>{r.name}</strong>
              <small className="muted ellipsis">{r.description || `${r.members}명 참여 중`}</small>
            </span>
            {mine.has(r.id) ? (
              <button
                type="button"
                className="ghost sm"
                onClick={() => {
                  onClose();
                  go('room/' + r.id);
                }}
              >
                열기
              </button>
            ) : (
              <button
                type="button"
                className="primary sm"
                onClick={async () => {
                  const { error } = await supabase.rpc('join_room', { p_room: r.id });
                  if (error) return setErr(errText(error));
                  await reloadRooms();
                  onClose();
                  go('room/' + r.id);
                }}
              >
                참여
              </button>
            )}
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export { roomTitle };
