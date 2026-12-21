import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, errText } from '../supabase';
import { useApprovedPeople, useStore } from '../store';
import { go } from '../router';
import type { Notice, Poll, PollOption, Profile, RoomRow } from '../types';
import { Avatar, Body, Empty, Icon, Modal, PersonPicker, Spinner } from '../ui';
import { dateTime, displayName, fromLocalInput, shortTime } from '../util';

// ── 공지 ──────────────────────────────────────────
type NoticeRow = Notice & { notice_reads: { user_id: string; read_at: string }[] };

export function NoticesPanel({ roomId, memberCount, members }: { roomId: string; memberCount: number; members: Profile[] }) {
  const { me, person, toast } = useStore();
  const [list, setList] = useState<NoticeRow[] | null>(null);
  const [writing, setWriting] = useState(false);
  const [who, setWho] = useState<NoticeRow | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('notices')
      .select('*, notice_reads(user_id, read_at)')
      .eq('room_id', roomId)
      .order('created_at', { ascending: false });
    setList((data as NoticeRow[]) ?? []);
  }, [roomId]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('notices-' + roomId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notices', filter: `room_id=eq.${roomId}` }, load)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notice_reads' }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [roomId, load]);

  // 열어 본 공지는 읽음 처리
  useEffect(() => {
    const unread = list?.filter((n) => !n.notice_reads.some((r) => r.user_id === me.id)) ?? [];
    if (unread.length)
      supabase
        .from('notice_reads')
        .upsert(unread.map((n) => ({ notice_id: n.id, user_id: me.id })), { ignoreDuplicates: true })
        .then(() => {});
  }, [list, me.id]);

  return (
    <div className="panel">
      <div className="panel-head">
        <p className="muted">공지를 올리면 방 멤버 모두에게 알림이 가고, 누가 읽었는지 볼 수 있어요.</p>
        <button type="button" className="primary sm" onClick={() => setWriting(true)}>
          <Icon name="plus" size={16} /> 공지 쓰기
        </button>
      </div>
      {!list && <Spinner />}
      {list?.length === 0 && <Empty icon="megaphone" title="공지가 없어요" />}
      <ul className="card-list">
        {list?.map((n) => {
          const author = person(n.author_id);
          const reads = n.notice_reads.length;
          return (
            <li key={n.id} className="card">
              <div className="card-head">
                <Avatar p={author} size={28} />
                <span className="grow">
                  <strong>{displayName(author)}</strong>
                  <small className="muted"> · {shortTime(n.created_at)}</small>
                </span>
                {(n.author_id === me.id || me.role === 'admin') && (
                  <button
                    type="button"
                    className="icon-btn sm"
                    aria-label="공지 삭제"
                    onClick={async () => {
                      if (!window.confirm('이 공지를 지울까요?')) return;
                      const { error } = await supabase.from('notices').delete().eq('id', n.id);
                      if (error) toast(errText(error));
                    }}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                )}
              </div>
              <h3>{n.title}</h3>
              {n.body && (
                <p className="pre">
                  <Body text={n.body} />
                </p>
              )}
              <button type="button" className="link small" onClick={() => setWho(n)}>
                읽음 {reads}/{memberCount}
                {reads < memberCount && ` · 안 읽은 사람 ${memberCount - reads}명`}
              </button>
            </li>
          );
        })}
      </ul>
      {writing && <NoticeForm roomId={roomId} onClose={() => setWriting(false)} onDone={load} />}
      {who && (
        <Modal title="읽음 확인" onClose={() => setWho(null)}>
          <ReadList members={members} reads={who.notice_reads} />
        </Modal>
      )}
    </div>
  );
}

function ReadList({ members, reads }: { members: Profile[]; reads: { user_id: string; read_at: string }[] }) {
  const read = new Map(reads.map((r) => [r.user_id, r.read_at]));
  const unread = members.filter((p) => !read.has(p.id));
  const done = members.filter((p) => read.has(p.id));
  return (
    <div className="read-list">
      <p className="field-label">안 읽음 {unread.length}명</p>
      <ul className="plain-list">
        {unread.map((p) => (
          <li key={p.id} className="person-row">
            <Avatar p={p} size={28} /> {displayName(p)} <small className="muted">{p.department}</small>
          </li>
        ))}
      </ul>
      <p className="field-label">읽음 {done.length}명</p>
      <ul className="plain-list">
        {done.map((p) => (
          <li key={p.id} className="person-row">
            <Avatar p={p} size={28} /> {displayName(p)} <small className="muted push">{shortTime(read.get(p.id)!)}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NoticeForm({ roomId, onClose, onDone }: { roomId: string; onClose: () => void; onDone: () => void }) {
  const { me } = useStore();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title="공지 쓰기"
      onClose={onClose}
      footer={
        <>
          {err && <p className="error grow">{err}</p>}
          <button type="button" className="ghost" onClick={onClose}>
            취소
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || !title.trim()}
            onClick={async () => {
              setBusy(true);
              const { error } = await supabase.from('notices').insert({ room_id: roomId, author_id: me.id, title: title.trim(), body: body.trim() });
              if (error) {
                setErr(errText(error));
                return setBusy(false);
              }
              onDone();
              onClose();
            }}
          >
            올리기
          </button>
        </>
      }
    >
      <label className="field">
        <span>제목</span>
        <input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </label>
      <label className="field">
        <span>내용</span>
        <textarea rows={6} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} />
      </label>
    </Modal>
  );
}

// ── 투표 ──────────────────────────────────────────
type PollRow = Poll & { poll_options: PollOption[] };

export function PollsPanel({ roomId, memberCount }: { roomId: string; memberCount: number }) {
  const { me, person, toast } = useStore();
  const [polls, setPolls] = useState<PollRow[] | null>(null);
  const [votes, setVotes] = useState<{ poll_id: string; option_id: string; user_id: string }[]>([]);
  const [making, setMaking] = useState(false);
  const [draft, setDraft] = useState<Record<string, string[]>>({});

  const load = useCallback(async () => {
    const { data } = await supabase.from('polls').select('*, poll_options(*)').eq('room_id', roomId).order('created_at', { ascending: false });
    const ps = (data as PollRow[]) ?? [];
    setPolls(ps);
    if (ps.length) {
      const { data: v } = await supabase.from('poll_votes').select('poll_id, option_id, user_id').in('poll_id', ps.map((p) => p.id));
      setVotes(v ?? []);
    } else setVotes([]);
  }, [roomId]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('polls-' + roomId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'polls', filter: `room_id=eq.${roomId}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'poll_votes' }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [roomId, load]);

  const vote = async (p: PollRow, ids: string[]) => {
    const { error } = await supabase.rpc('vote_poll', { p_poll: p.id, p_options: ids });
    if (error) return toast(errText(error));
    setDraft((d) => {
      const { [p.id]: _done, ...rest } = d; // eslint-disable-line @typescript-eslint/no-unused-vars
      return rest;
    });
    load();
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <p className="muted">투표를 만들면 방 멤버에게 알림이 가요.</p>
        <button type="button" className="primary sm" onClick={() => setMaking(true)}>
          <Icon name="plus" size={16} /> 투표 만들기
        </button>
      </div>
      {!polls && <Spinner />}
      {polls?.length === 0 && <Empty icon="poll" title="진행 중인 투표가 없어요" />}
      <ul className="card-list">
        {polls?.map((p) => {
          const pv = votes.filter((v) => v.poll_id === p.id);
          const voters = new Set(pv.map((v) => v.user_id));
          const myVotes = pv.filter((v) => v.user_id === me.id).map((v) => v.option_id);
          const ended = p.closed || (!!p.closes_at && new Date(p.closes_at) < new Date());
          const sel = draft[p.id] ?? myVotes;
          const opts = [...p.poll_options].sort((a, b) => a.position - b.position);
          return (
            <li key={p.id} className="card">
              <div className="card-head">
                <span className="grow">
                  <strong>{p.question}</strong>
                  <small className="muted">
                    {' '}
                    · {displayName(person(p.created_by))} · {p.multiple ? '여러 개 선택' : '하나만 선택'}
                    {p.closes_at && ` · ${dateTime(p.closes_at)} 마감`}
                  </small>
                </span>
                {ended && <span className="tag">마감</span>}
              </div>
              <ul className="poll-opts">
                {opts.map((o) => {
                  const n = pv.filter((v) => v.option_id === o.id).length;
                  const pct = voters.size ? Math.round((n / voters.size) * 100) : 0;
                  const on = sel.includes(o.id);
                  return (
                    <li key={o.id}>
                      <button
                        type="button"
                        className={'poll-opt' + (on ? ' on' : '')}
                        disabled={ended}
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            [p.id]: p.multiple ? (on ? sel.filter((x) => x !== o.id) : [...sel, o.id]) : [o.id],
                          }))
                        }
                      >
                        <span className="poll-bar" style={{ width: pct + '%' }} />
                        <span className="poll-label">
                          {on && <Icon name="check" size={14} />} {o.label}
                        </span>
                        <span className="poll-n">{n}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="row">
                <small className="muted grow">
                  {voters.size}/{memberCount}명 참여
                </small>
                {!ended && (
                  <button
                    type="button"
                    className="primary sm"
                    disabled={JSON.stringify([...sel].sort()) === JSON.stringify([...myVotes].sort())}
                    onClick={() => vote(p, sel)}
                  >
                    {myVotes.length ? '다시 투표' : '투표하기'}
                  </button>
                )}
                {!ended && p.created_by === me.id && (
                  <button
                    type="button"
                    className="ghost sm"
                    onClick={async () => {
                      await supabase.from('polls').update({ closed: true }).eq('id', p.id);
                      load();
                    }}
                  >
                    마감
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {making && <PollForm roomId={roomId} onClose={() => setMaking(false)} onDone={load} />}
    </div>
  );
}

function PollForm({ roomId, onClose, onDone }: { roomId: string; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [opts, setOpts] = useState(['', '']);
  const [multiple, setMultiple] = useState(false);
  const [closes, setCloses] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal
      title="투표 만들기"
      onClose={onClose}
      footer={
        <>
          {err && <p className="error grow">{err}</p>}
          <button type="button" className="ghost" onClick={onClose}>
            취소
          </button>
          <button
            type="button"
            className="primary"
            disabled={!q.trim() || opts.filter((o) => o.trim()).length < 2}
            onClick={async () => {
              const { error } = await supabase.rpc('create_poll', {
                p_room: roomId,
                p_question: q,
                p_options: opts,
                p_multiple: multiple,
                p_closes_at: fromLocalInput(closes),
              });
              if (error) return setErr(errText(error));
              onDone();
              onClose();
            }}
          >
            만들기
          </button>
        </>
      }
    >
      <label className="field">
        <span>질문</span>
        <input value={q} maxLength={200} onChange={(e) => setQ(e.target.value)} autoFocus />
      </label>
      <p className="field-label">선택지</p>
      {opts.map((o, i) => (
        <div key={i} className="row">
          <input
            className="grow"
            value={o}
            maxLength={100}
            placeholder={`선택지 ${i + 1}`}
            onChange={(e) => setOpts(opts.map((x, j) => (j === i ? e.target.value : x)))}
          />
          {opts.length > 2 && (
            <button type="button" className="icon-btn sm" onClick={() => setOpts(opts.filter((_, j) => j !== i))} aria-label="선택지 빼기">
              <Icon name="close" size={16} />
            </button>
          )}
        </div>
      ))}
      {opts.length < 10 && (
        <button type="button" className="link" onClick={() => setOpts([...opts, ''])}>
          + 선택지 추가
        </button>
      )}
      <label className="check-row">
        <input type="checkbox" checked={multiple} onChange={(e) => setMultiple(e.target.checked)} />
        <span>여러 개 고를 수 있게</span>
      </label>
      <label className="field">
        <span>마감 (선택)</span>
        <input type="datetime-local" value={closes} onChange={(e) => setCloses(e.target.value)} />
      </label>
    </Modal>
  );
}

// ── 멤버·방 설정 ──────────────────────────────────────
export function MembersPanel({ room, members }: { room: RoomRow; members: Profile[] }) {
  const { me, reloadRooms, toast } = useStore();
  const people = useApprovedPeople();
  const [inviting, setInviting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState(room.name);
  const [desc, setDesc] = useState(room.description ?? '');
  const owner = room.my_role === 'owner' || me.role === 'admin';
  const ids = useMemo(() => members.map((m) => m.id), [members]);

  const openDm = async (id: string) => {
    const { data, error } = await supabase.rpc('open_dm', { p_user: id });
    if (error) return toast(errText(error));
    await reloadRooms();
    go('room/' + data);
  };

  return (
    <div className="panel">
      <section className="settings-block">
        <label className="check-row">
          <input
            type="checkbox"
            checked={!room.muted}
            onChange={async (e) => {
              await supabase.from('room_members').update({ muted: !e.target.checked }).match({ room_id: room.id, user_id: me.id });
              reloadRooms();
            }}
          />
          <span>
            이 방 새 메시지 알림 받기 <small className="muted">꺼도 @멘션과 답장 알림은 와요.</small>
          </span>
        </label>
      </section>

      {owner && (
        <section className="settings-block">
          <p className="field-label">방 설정</p>
          <label className="field">
            <span>방 이름</span>
            <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>설명</span>
            <input value={desc} maxLength={500} onChange={(e) => setDesc(e.target.value)} />
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={room.is_public}
              onChange={async (e) => {
                await supabase.from('rooms').update({ is_public: e.target.checked }).eq('id', room.id);
                reloadRooms();
              }}
            />
            <span>
              공개방 <small className="muted">끄면 목록에서 숨겨지고 방장이 초대한 사람만 들어올 수 있어요.</small>
            </span>
          </label>
          <div className="row">
            <button
              type="button"
              className="primary sm"
              disabled={!name.trim() || (name === room.name && desc === (room.description ?? ''))}
              onClick={async () => {
                const { error } = await supabase.from('rooms').update({ name: name.trim(), description: desc.trim() || null }).eq('id', room.id);
                if (error) return toast(errText(error));
                toast('저장했어요.');
                reloadRooms();
              }}
            >
              저장
            </button>
            <span className="grow" />
            <button
              type="button"
              className="danger-btn sm"
              onClick={async () => {
                if (!window.confirm(`'${room.name}' 방을 지울까요? 메시지·공지·업무가 모두 사라지고 되돌릴 수 없어요.`)) return;
                const { error } = await supabase.from('rooms').delete().eq('id', room.id);
                if (error) return toast(errText(error));
                await reloadRooms();
                go('');
              }}
            >
              방 삭제
            </button>
          </div>
        </section>
      )}

      <div className="panel-head">
        <p className="field-label">멤버 {members.length}명</p>
        {room.is_public || owner ? (
          <button type="button" className="primary sm" onClick={() => setInviting(true)}>
            <Icon name="plus" size={16} /> 초대
          </button>
        ) : (
          <small className="muted">비공개방은 방장만 초대할 수 있어요</small>
        )}
      </div>
      <ul className="plain-list">
        {members.map((p) => (
          <li key={p.id} className="person-row">
            <Avatar p={p} size={36} />
            <span className="grow min0">
              <strong>{displayName(p)}</strong> {p.id === me.id && <small className="tag">나</small>}
              <small className="muted block">{[p.department, p.title, p.phone_ext && `☎ ${p.phone_ext}`].filter(Boolean).join(' · ')}</small>
            </span>
            {p.id !== me.id && (
              <button type="button" className="ghost sm" onClick={() => openDm(p.id)}>
                1:1
              </button>
            )}
            {owner && p.id !== me.id && (
              <button
                type="button"
                className="icon-btn sm"
                aria-label="내보내기"
                title="내보내기"
                onClick={async () => {
                  if (!window.confirm(`${displayName(p)}님을 이 방에서 내보낼까요?`)) return;
                  const { error } = await supabase.from('room_members').delete().match({ room_id: room.id, user_id: p.id });
                  if (error) toast(errText(error));
                }}
              >
                <Icon name="close" size={16} />
              </button>
            )}
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="danger-btn sm leave"
        onClick={async () => {
          const last = members.every((p) => p.id === me.id);
          if (!window.confirm(last ? '마지막 참여자예요. 나가면 이 방과 대화·공지·투표·업무·일정 기록이 모두 지워져요. 나갈까요?' : '이 방에서 나갈까요?')) return;
          const { error } = await supabase.from('room_members').delete().match({ room_id: room.id, user_id: me.id });
          if (error) return toast(errText(error));
          await reloadRooms();
          go('');
        }}
      >
        <Icon name="logout" size={16} /> 방 나가기
      </button>

      {inviting && (
        <Modal
          title="멤버 초대"
          onClose={() => setInviting(false)}
          footer={
            <>
              <button type="button" className="ghost" onClick={() => setInviting(false)}>
                취소
              </button>
              <button
                type="button"
                className="primary"
                disabled={!picked.length}
                onClick={async () => {
                  const { error } = await supabase.rpc('add_members', { p_room: room.id, p_users: picked });
                  if (error) return toast(errText(error));
                  setPicked([]);
                  setInviting(false);
                  reloadRooms();
                  toast('초대했어요.');
                }}
              >
                {picked.length ? `${picked.length}명 초대` : '초대'}
              </button>
            </>
          }
        >
          <PersonPicker people={people} selected={picked} onChange={setPicked} exclude={ids} />
        </Modal>
      )}
    </div>
  );
}
