import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, errText } from '../supabase';
import { useStore } from '../store';
import { go } from '../router';
import type { EventRow, Rsvp, Task } from '../types';
import { Avatar, Empty, Icon, Modal, Spinner } from '../ui';
import { clock, dateTime, dayLabel, displayName, fromLocalInput, sameDay, toLocalInput } from '../util';

type Ev = EventRow & { event_rsvps: Rsvp[] };
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
type View = 'all' | 'dept' | 'personal';
const VIEWS: [View, string, 'calendar' | 'people' | 'user'][] = [
  ['all', '전체', 'calendar'],
  ['dept', '부서 일정', 'people'],
  ['personal', '개인 일정', 'user'],
];
/** 부서 일정 = 부서 공유 + 예전 방 공유 일정, 개인 일정 = 나만 보는 일정 */
const isShared = (e: EventRow) => e.scope === 'dept' || !!e.room_id;
const evLabel = (e: EventRow, roomName?: string) =>
  e.scope === 'dept' ? '부서 · ' + (e.department ?? '') : e.room_id ? roomName ?? '방 일정' : '개인';

export default function CalendarPage({ openId }: { openId?: string }) {
  const { me, rooms } = useStore();
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [picked, setPicked] = useState(() => new Date());
  const [events, setEvents] = useState<Ev[] | null>(null);
  const [dues, setDues] = useState<Task[]>([]);
  const [creating, setCreating] = useState(false);
  const [view, setViewRaw] = useState<View>(() => (localStorage.getItem('cal.view') as View) || 'all');
  const setView = (v: View) => {
    setViewRaw(v);
    localStorage.setItem('cal.view', v);
  };
  const [editing, setEditing] = useState<Ev | null>(null);
  const { toast } = useStore();
  // 더블클릭: 내가 등록한 일정은 수정 창, 아니면 안내
  const tryEdit = (e: Ev) => {
    if (e.created_by !== me.id) return toast('일정은 등록한 사람만 고칠 수 있어요.');
    setEditing(e);
  };

  const start = new Date(month.getFullYear(), month.getMonth(), 1 - month.getDay());
  const end = new Date(start);
  end.setDate(start.getDate() + 42);

  const load = useCallback(async () => {
    const [{ data: ev }, { data: ts }] = await Promise.all([
      supabase
        .from('events')
        .select('*, event_rsvps(event_id, user_id, status)')
        .gte('starts_at', start.toISOString())
        .lt('starts_at', end.toISOString())
        .order('starts_at'),
      supabase
        .from('tasks')
        .select('*')
        .eq('assignee_id', me.id)
        .neq('status', 'done')
        .gte('due_at', start.toISOString())
        .lt('due_at', end.toISOString()),
    ]);
    setEvents((ev as Ev[]) ?? []);
    setDues((ts as Task[]) ?? []);
  }, [start.getTime(), me.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load();
    const ch = supabase
      .channel('calendar')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'events' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'event_rsvps' }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [load]);

  const days = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
  const shown = (events ?? []).filter((e) => view === 'all' || (view === 'dept') === isShared(e));
  const onDay = (d: Date) => shown.filter((e) => sameDay(new Date(e.starts_at), d));
  // 내 업무 마감은 개인 일정 쪽에 함께 보인다
  const dueOn = (d: Date) => (view === 'dept' ? [] : dues.filter((t) => t.due_at && sameDay(new Date(t.due_at), d)));
  const countOf = (v: View) => (events ?? []).filter((e) => v === 'all' || (v === 'dept') === isShared(e)).length;
  const selected = onDay(picked);
  const selectedDue = dueOn(picked);
  const today = new Date();
  const opened = useMemo(() => events?.find((e) => e.id === openId), [events, openId]);

  return (
    <div className="page">
      <header className="page-head">
        <h1>일정</h1>
        <button type="button" className="primary" onClick={() => setCreating(true)}>
          <Icon name="plus" size={18} /> 일정 추가
        </button>
      </header>
      <div className="seg cal-view" role="tablist" aria-label="일정 구분">
        {VIEWS.map(([v, label, icon]) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
            <Icon name={icon} size={15} /> {label} <small className="muted">{events ? countOf(v) : ''}</small>
          </button>
        ))}
      </div>
      <div className="cal-wrap">
        <section className="cal">
          <div className="cal-nav">
            <button type="button" className="icon-btn" aria-label="이전 달" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
              <Icon name="back" />
            </button>
            <h2>
              {month.getFullYear()}년 {month.getMonth() + 1}월
            </h2>
            <button
              type="button"
              className="icon-btn flip"
              aria-label="다음 달"
              onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
            >
              <Icon name="back" />
            </button>
            <button
              type="button"
              className="ghost sm"
              onClick={() => {
                setMonth(new Date(today.getFullYear(), today.getMonth(), 1));
                setPicked(today);
              }}
            >
              오늘
            </button>
          </div>
          <div className="cal-grid">
            {WEEK.map((w, i) => (
              <div key={w} className={'cal-w' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '')}>
                {w}
              </div>
            ))}
            {days.map((d) => {
              const evs = onDay(d);
              const ds = dueOn(d);
              return (
                <button
                  type="button"
                  key={d.toISOString()}
                  className={
                    'cal-d' +
                    (d.getMonth() !== month.getMonth() ? ' out' : '') +
                    (sameDay(d, today) ? ' today' : '') +
                    (sameDay(d, picked) ? ' on' : '') +
                    (d.getDay() === 0 ? ' sun' : d.getDay() === 6 ? ' sat' : '')
                  }
                  onClick={() => setPicked(d)}
                >
                  <span className="cal-n">{d.getDate()}</span>
                  <span className="cal-items">
                    {evs.slice(0, 2).map((e) => (
                      <span
                        key={e.id}
                        className={'cal-chip' + (isShared(e) ? ' dept' : ' personal')}
                        title={e.created_by === me.id ? `${e.title} · 더블클릭해서 고치기` : e.title}
                        onDoubleClick={(ev) => {
                          ev.stopPropagation();
                          setPicked(d);
                          tryEdit(e);
                        }}
                      >
                        {e.title}
                      </span>
                    ))}
                    {ds.length > 0 && <span className="cal-chip due">마감 {ds.length}</span>}
                    {evs.length > 2 && <span className="muted small">+{evs.length - 2}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
        <section className="cal-side">
          <h3>{dayLabel(picked)}</h3>
          {!events && <Spinner />}
          {events && selected.length === 0 && selectedDue.length === 0 && (
            <p className="muted">{view === 'dept' ? '부서 일정이 없어요.' : view === 'personal' ? '개인 일정이 없어요.' : '일정이 없어요.'}</p>
          )}
          <ul className="card-list">
            {selectedDue.map((t) => (
              <li key={t.id}>
                <button type="button" className="card due-card" onClick={() => go('task/' + t.id)}>
                  <span className="tag p-urgent">업무 마감</span> <strong>{t.title}</strong>
                  <small className="muted block">{clock(new Date(t.due_at!))}</small>
                </button>
              </li>
            ))}
            {selected.map((e) => (
              <li key={e.id}>
                <EventCard e={e} roomName={rooms.find((r) => r.id === e.room_id)?.name} onChanged={load} onEdit={() => tryEdit(e)} />
              </li>
            ))}
          </ul>
        </section>
      </div>
      {creating && (
        <EventForm
          date={picked}
          defaultScope={view === 'dept' ? 'dept' : 'personal'}
          onClose={() => setCreating(false)}
          onDone={(d) => {
            setPicked(d);
            setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
            load();
          }}
        />
      )}
      {editing && (
        <EventForm
          date={new Date(editing.starts_at)}
          edit={editing}
          onClose={() => setEditing(null)}
          onDone={(d) => {
            setPicked(d);
            setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
            load();
          }}
        />
      )}
      {openId && (
        <Modal title="일정" onClose={() => go('calendar')}>
          {opened ? <EventCard e={opened} roomName={rooms.find((r) => r.id === opened.room_id)?.name} onChanged={load} /> : <EventLoader id={openId} />}
        </Modal>
      )}
    </div>
  );
}

function EventLoader({ id }: { id: string }) {
  const { rooms } = useStore();
  const [e, setE] = useState<Ev | null | undefined>(undefined);
  const load = useCallback(() => {
    supabase
      .from('events')
      .select('*, event_rsvps(event_id, user_id, status)')
      .eq('id', id)
      .maybeSingle()
      .then(({ data }) => setE(data as Ev | null));
  }, [id]);
  useEffect(load, [load]);
  if (e === undefined) return <Spinner />;
  if (!e) return <Empty icon="calendar" title="볼 수 없는 일정이에요" />;
  return <EventCard e={e} roomName={rooms.find((r) => r.id === e.room_id)?.name} onChanged={load} />;
}

function EventCard({ e, roomName, onChanged, onEdit }: { e: Ev; roomName?: string; onChanged: () => void; onEdit?: () => void }) {
  const { me, person, rooms, toast } = useStore();
  const mine = e.event_rsvps.find((r) => r.user_id === me.id)?.status;
  const yes = e.event_rsvps.filter((r) => r.status === 'yes');
  const rsvp = async (status: Rsvp['status']) => {
    const { error } =
      mine === status
        ? await supabase.from('event_rsvps').delete().match({ event_id: e.id, user_id: me.id })
        : await supabase.from('event_rsvps').upsert({ event_id: e.id, user_id: me.id, status });
    if (error) return toast(errText(error));
    onChanged();
  };
  const canEdit = !!onEdit && e.created_by === me.id;
  return (
    <div
      className={'card' + (canEdit ? ' editable' : '')}
      title={canEdit ? '더블클릭해서 고치기' : undefined}
      onDoubleClick={(ev) => {
        // 참석 버튼 등을 빠르게 누른 경우는 제외
        if (!onEdit || (ev.target as HTMLElement).closest('button')) return;
        onEdit();
      }}
    >
      <div className="card-head">
        <span className="grow">
          <strong>{e.title}</strong>
          <small className="muted block">
            {dateTime(e.starts_at)}
            {e.ends_at && ` ~ ${clock(new Date(e.ends_at))}`}
            {e.location && ` · ${e.location}`}
          </small>
        </span>
        <span className={'tag ev-tag' + (isShared(e) ? ' dept' : ' personal')}>{evLabel(e, roomName)}</span>
      </div>
      {e.description && <p className="pre">{e.description}</p>}
      {isShared(e) && (
        <>
          <div className="row wrap">
            {(
              [
                ['yes', '참석'],
                ['maybe', '미정'],
                ['no', '불참'],
              ] as [Rsvp['status'], string][]
            ).map(([s, label]) => (
              <button key={s} type="button" className={'chip' + (mine === s ? ' on' : '')} onClick={() => rsvp(s)}>
                {label} {e.event_rsvps.filter((r) => r.status === s).length}
              </button>
            ))}
          </div>
          {yes.length > 0 && (
            <div className="avatars" title={yes.map((r) => displayName(person(r.user_id))).join(', ')}>
              {yes.slice(0, 8).map((r) => (
                <Avatar key={r.user_id} p={person(r.user_id)} size={24} />
              ))}
            </div>
          )}
        </>
      )}
      {e.source_room_id && rooms.some((r) => r.id === e.source_room_id) && (
        <button type="button" className="link small src-link" onClick={() => go('room/' + e.source_room_id + (e.source_message_id ? '/m/' + e.source_message_id : ''))}>
          <Icon name="chat" size={13} /> 원본 대화 보기
        </button>
      )}
      <small className="muted">
        {displayName(person(e.created_by))}님이 등록
        {isShared(e) ? ' · 참석·미정으로 표시하면 1시간 전에 알려 줘요' : ' · 시작 1시간 전에 알려 줘요'}
      </small>
      {e.created_by === me.id && (
        <div className="row end">
          {onEdit && (
            <button type="button" className="link small" onClick={onEdit}>
              수정
            </button>
          )}
          <button
            type="button"
            className="link small danger"
            onClick={async () => {
              if (!window.confirm('이 일정을 지울까요?')) return;
              const { error } = await supabase.from('events').delete().eq('id', e.id);
              if (error) return toast(errText(error));
              onChanged();
            }}
          >
            삭제
          </button>
        </div>
      )}
    </div>
  );
}

export interface EventPrefill {
  title: string;
  description: string;
  start: Date | null;
  messageId: string;
  roomName: string;
}

export function EventForm({
  date,
  edit,
  prefill,
  defaultScope = 'personal',
  onClose,
  onDone,
}: {
  date: Date;
  edit?: Ev;
  prefill?: EventPrefill;
  defaultScope?: 'personal' | 'dept';
  onClose: () => void;
  onDone?: (d: Date) => void;
}) {
  const { me, rooms, toast } = useStore();
  const base = new Date(prefill?.start ?? date);
  if (!prefill?.start) base.setHours(10, 0, 0, 0);
  const myDept = me.department?.trim() || '';
  const [title, setTitle] = useState(edit?.title ?? prefill?.title ?? '');
  const [scope, setScope] = useState<'personal' | 'dept'>(edit?.scope ?? (defaultScope === 'dept' && myDept ? 'dept' : 'personal'));
  const room = edit?.room_id ?? '';
  const [startsAt, setStartsAt] = useState(toLocalInput(edit?.starts_at ?? base.toISOString()));
  const [endsAt, setEndsAt] = useState(toLocalInput(edit?.ends_at ?? null));
  const [location, setLocation] = useState(edit?.location ?? '');
  const [desc, setDesc] = useState(edit?.description ?? prefill?.description ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const s = fromLocalInput(startsAt)!;
    const e = fromLocalInput(endsAt);
    if (e && new Date(e) < new Date(s)) return setErr('끝나는 시각이 시작보다 빨라요.');
    const row = {
      title: title.trim(),
      room_id: room || null,
      scope: room ? 'personal' : scope,
      starts_at: s,
      ends_at: e,
      location: location.trim() || null,
      description: desc.trim(),
    };
    setBusy(true);
    const { error } = edit
      ? await supabase.from('events').update(row).eq('id', edit.id)
      : await supabase.from('events').insert({ ...row, created_by: me.id, source_message_id: prefill?.messageId ?? null });
    setBusy(false);
    if (error) return setErr(errText(error));
    if (edit) toast('일정을 고쳤어요.');
    else if (prefill) toast(scope === 'dept' ? '부서 일정에 등록했어요.' : '개인 일정에 등록했어요.');
    onDone?.(new Date(s));
    onClose();
  };
  return (
    <Modal
      title={edit ? '일정 수정' : prefill ? '일정으로 등록' : '일정 추가'}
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
            disabled={busy || !title.trim() || !startsAt}
            onClick={save}
          >
            {edit ? '저장' : '등록'}
          </button>
        </>
      }
    >
      <label className="field">
        <span>제목</span>
        <input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </label>
      {prefill && (
        <p className="hint src-hint">
          <Icon name="chat" size={14} /> ‘{prefill.roomName}’ 대화에서 가져왔어요. 원본 대화로 돌아갈 수 있게 연결해 둬요.
        </p>
      )}
      {room ? (
        <p className="hint">예전에 ‘{rooms.find((r) => r.id === room)?.name ?? '대화방'}’에 공유한 일정이에요.</p>
      ) : (
        <div className="field">
          <span>어디에 등록할까요?</span>
          <div className="scope-pick" role="radiogroup" aria-label="일정 구분">
            <button type="button" role="radio" aria-checked={scope === 'personal'} className={scope === 'personal' ? 'on' : ''} onClick={() => setScope('personal')}>
              <Icon name="user" size={18} />
              <strong>개인 일정</strong>
              <small>나만 봐요</small>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={scope === 'dept'}
              className={scope === 'dept' ? 'on' : ''}
              disabled={!myDept}
              onClick={() => setScope('dept')}
            >
              <Icon name="people" size={18} />
              <strong>부서 일정</strong>
              <small>{myDept ? myDept + ' 모두' : '내 정보에 부서가 없어요'}</small>
            </button>
          </div>
        </div>
      )}
      <div className="grid2">
        <label className="field">
          <span>시작</span>
          <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
        </label>
        <label className="field">
          <span>끝 (선택)</span>
          <input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
        </label>
      </div>
      <label className="field">
        <span>장소 (선택)</span>
        <input value={location} maxLength={100} onChange={(e) => setLocation(e.target.value)} />
      </label>
      <label className="field">
        <span>메모 (선택)</span>
        <textarea rows={3} value={desc} maxLength={2000} onChange={(e) => setDesc(e.target.value)} />
      </label>
      {scope === 'dept' && !room && !edit && <p className="hint">{myDept} 사람 모두에게 알림이 가요.</p>}
      {edit && <p className="hint">시작 시각을 바꾸면 참석·미정인 사람에게 바뀐 시각 1시간 전에 다시 알려 줘요.</p>}
    </Modal>
  );
}
