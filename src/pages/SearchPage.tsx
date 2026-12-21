import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '../supabase';
import { useApprovedPeople, useStore } from '../store';
import { go } from '../router';
import type { EventRow, Message, Task } from '../types';
import { Avatar, AwayTag, Empty, Icon, Spinner } from '../ui';
import { dateTime, displayName, plainText, shortTime, STATUS_LABEL } from '../util';
import { roomTitle } from './ChatPage';

type Kind = 'all' | 'msg' | 'task' | 'doc' | 'event' | 'people';
const KINDS: [Kind, string][] = [
  ['all', '전체'],
  ['msg', '대화'],
  ['task', '업무'],
  ['doc', '문서'],
  ['event', '일정'],
  ['people', '사람·방'],
];
const LIMIT = 30;

interface Hits {
  msgs: Pick<Message, 'id' | 'room_id' | 'sender_id' | 'parent_id' | 'body' | 'file_name' | 'created_at'>[];
  tasks: Task[];
  docs: { task_id: string; title: string; file_name?: string; at: string; task_title?: string }[];
  events: EventRow[];
}

/** ilike 패턴: %, _, \ 는 글자 그대로 */
const pattern = (k: string) => '%' + k.replace(/[\\%_]/g, (c) => '\\' + c) + '%';

/** 찾은 글자 강조 */
function Mark({ text, k, max = 140 }: { text: string; k: string; max?: number }) {
  const lower = text.toLowerCase();
  const i = lower.indexOf(k.toLowerCase());
  // 찾은 곳 근처만 잘라 보여 준다
  let s = text;
  let at = i;
  if (i > 40 && text.length > max) {
    s = '…' + text.slice(i - 30);
    at = 31;
  }
  if (s.length > max) s = s.slice(0, max) + '…';
  if (at < 0 || at >= s.length) return <>{s}</>;
  return (
    <>
      {s.slice(0, at)}
      <mark>{s.slice(at, at + k.length)}</mark>
      {s.slice(at + k.length)}
    </>
  );
}

function uniq<T>(list: T[], key: (x: T) => string) {
  const seen = new Set<string>();
  return list.filter((x) => (seen.has(key(x)) ? false : (seen.add(key(x)), true)));
}

export default function SearchPage() {
  const { rooms, person } = useStore();
  const everyone = useApprovedPeople();
  const [q, setQ] = useState(() => sessionStorage.getItem('itc-search') ?? '');
  const [kind, setKind] = useState<Kind>('all');
  const [hits, setHits] = useState<Hits | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const k = q.trim();

  useEffect(() => {
    input.current?.focus();
  }, []);

  useEffect(() => {
    sessionStorage.setItem('itc-search', q);
    if (k.length < 2) {
      setHits(null);
      return;
    }
    let stale = false;
    setBusy(true);
    const t = window.setTimeout(async () => {
      const p = pattern(k);
      const [mb, mf, tt, td, dt, dv, et, el, ed] = await Promise.all([
        supabase.from('messages').select('id, room_id, sender_id, parent_id, body, file_name, created_at').ilike('body', p).order('created_at', { ascending: false }).limit(LIMIT),
        supabase.from('messages').select('id, room_id, sender_id, parent_id, body, file_name, created_at').ilike('file_name', p).order('created_at', { ascending: false }).limit(LIMIT),
        supabase.from('tasks').select('*').ilike('title', p).order('updated_at', { ascending: false }).limit(LIMIT),
        supabase.from('tasks').select('*').ilike('description', p).order('updated_at', { ascending: false }).limit(LIMIT),
        supabase.from('task_docs').select('task_id, title, updated_at, tasks(title)').ilike('title', p).order('updated_at', { ascending: false }).limit(LIMIT),
        supabase.from('task_doc_versions').select('task_id, file_name, created_at, task_docs(title), tasks(title)').ilike('file_name', p).order('created_at', { ascending: false }).limit(LIMIT),
        supabase.from('events').select('*').ilike('title', p).order('starts_at', { ascending: false }).limit(LIMIT),
        supabase.from('events').select('*').ilike('location', p).order('starts_at', { ascending: false }).limit(LIMIT),
        supabase.from('events').select('*').ilike('description', p).order('starts_at', { ascending: false }).limit(LIMIT),
      ]);
      if (stale) return;
      type DocRow = { task_id: string; title: string; updated_at: string; tasks: { title: string } | null };
      type VerRow = { task_id: string; file_name: string; created_at: string; task_docs: { title: string } | null; tasks: { title: string } | null };
      const msgs = uniq([...(mb.data ?? []), ...(mf.data ?? [])], (m) => m.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
      const tasks = uniq([...((tt.data as Task[]) ?? []), ...((td.data as Task[]) ?? [])], (x) => x.id);
      const docs = uniq(
        [
          ...((dt.data as unknown as DocRow[]) ?? []).map((d) => ({ task_id: d.task_id, title: d.title, at: d.updated_at, task_title: d.tasks?.title })),
          ...((dv.data as unknown as VerRow[]) ?? []).map((v) => ({
            task_id: v.task_id,
            title: v.task_docs?.title ?? v.file_name,
            file_name: v.file_name,
            at: v.created_at,
            task_title: v.tasks?.title,
          })),
        ],
        (d) => d.task_id + '|' + d.title,
      );
      const events = uniq([...((et.data as EventRow[]) ?? []), ...((el.data as EventRow[]) ?? []), ...((ed.data as EventRow[]) ?? [])], (e) => e.id);
      setHits({ msgs, tasks, docs, events });
      setBusy(false);
    }, 300);
    return () => {
      stale = true;
      window.clearTimeout(t);
    };
  }, [k]); // eslint-disable-line react-hooks/exhaustive-deps

  const lk = k.toLowerCase();
  const people = useMemo(
    () => (k.length < 1 ? [] : everyone.filter((p) => [p.name, p.email, p.department, p.title].some((v) => v?.toLowerCase().includes(lk)))).slice(0, 20),
    [everyone, k, lk],
  );
  const roomHits = useMemo(() => (k.length < 1 ? [] : rooms.filter((r) => roomTitle(r).toLowerCase().includes(lk))).slice(0, 20), [rooms, k, lk]);

  const counts: Record<Kind, number> = {
    all: 0,
    msg: hits?.msgs.length ?? 0,
    task: hits?.tasks.length ?? 0,
    doc: hits?.docs.length ?? 0,
    event: hits?.events.length ?? 0,
    people: people.length + roomHits.length,
  };
  counts.all = counts.msg + counts.task + counts.doc + counts.event + counts.people;
  const show = (x: Kind) => kind === 'all' || kind === x;
  const cap = (n: number) => (kind === 'all' ? Math.min(n, 5) : n);

  const Section = ({ id, title, n, children }: { id: Kind; title: string; n: number; children: ReactNode }) =>
    show(id) && n > 0 ? (
      <section className="search-sec">
        <h3 className="sub-h">
          {title} <span className="muted">{n >= LIMIT ? `${LIMIT}+` : n}</span>
          {kind === 'all' && n > 5 && (
            <button type="button" className="link small push" onClick={() => setKind(id)}>
              모두 보기
            </button>
          )}
        </h3>
        <ul className="search-list">{children}</ul>
      </section>
    ) : null;

  const roomName = (id: string | null) => {
    const r = rooms.find((x) => x.id === id);
    return r ? roomTitle(r) : '개인';
  };

  return (
    <div className="page narrow search-page">
      <header className="page-head">
        <h1>검색</h1>
        <small className="muted only-desktop">Ctrl+K로 어디서든 열 수 있어요</small>
      </header>
      <label className="search-box big">
        <Icon name="search" size={18} />
        <input
          ref={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="대화, 업무, 문서, 일정, 사람을 한 번에 찾아요"
          aria-label="통합 검색"
        />
        {q && (
          <button type="button" className="icon-btn sm" aria-label="지우기" onClick={() => setQ('')}>
            ✕
          </button>
        )}
      </label>
      <div className="seg search-tabs" role="tablist">
        {KINDS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={kind === id} className={kind === id ? 'on' : ''} onClick={() => setKind(id)}>
            {label} {k.length >= 2 && counts[id] > 0 && <b className="muted">{counts[id]}</b>}
          </button>
        ))}
      </div>

      {k.length < 2 ? (
        <p className="muted search-help">두 글자 이상 입력하세요. 내가 볼 수 있는 대화방·업무·일정 안에서만 찾아요.</p>
      ) : busy && !hits ? (
        <Spinner />
      ) : counts.all === 0 && !busy ? (
        <Empty icon="search" title={`'${k}'(으)로 찾은 결과가 없어요`} />
      ) : (
        <>
          <Section id="people" title="사람·방" n={people.length + roomHits.length}>
            {roomHits.slice(0, cap(roomHits.length)).map((r) => (
              <li key={r.id}>
                <button type="button" className="search-hit" onClick={() => go('room/' + r.id)}>
                  <span className="room-icon sm">{r.kind === 'dm' ? '@' : r.is_public ? '#' : <Icon name="lock" size={14} />}</span>
                  <span className="grow min0">
                    <strong>
                      <Mark text={roomTitle(r)} k={k} />
                    </strong>
                    <small className="muted block">{r.kind === 'dm' ? '1:1 대화' : `대화방 · ${r.member_count}명`}</small>
                  </span>
                </button>
              </li>
            ))}
            {people.slice(0, cap(people.length)).map((p) => (
              <li key={p.id}>
                <div className="search-hit static">
                  <Avatar p={p} size={32} />
                  <span className="grow min0">
                    <strong>
                      <Mark text={displayName(p)} k={k} />
                    </strong>
                    <AwayTag p={p} />
                    <small className="muted block ellipsis">
                      {[p.department, p.title, p.phone_ext && `내선 ${p.phone_ext}`].filter(Boolean).join(' · ') || p.email}
                    </small>
                  </span>
                </div>
              </li>
            ))}
          </Section>

          <Section id="task" title="업무" n={hits?.tasks.length ?? 0}>
            {hits?.tasks.slice(0, cap(hits.tasks.length)).map((t) => (
              <li key={t.id}>
                <button type="button" className="search-hit" onClick={() => go('task/' + t.id)}>
                  <Icon name="task" size={18} />
                  <span className="grow min0">
                    <strong>
                      <Mark text={t.title} k={k} />
                    </strong>
                    <small className="muted block ellipsis">
                      {STATUS_LABEL[t.status]} · {roomName(t.room_id)} · 담당 {displayName(person(t.assignee_id)) || '없음'}
                      {!t.title.toLowerCase().includes(lk) && t.description && (
                        <>
                          {' · '}
                          <Mark text={t.description} k={k} max={80} />
                        </>
                      )}
                    </small>
                  </span>
                  <small className="muted">{shortTime(t.updated_at)}</small>
                </button>
              </li>
            ))}
          </Section>

          <Section id="msg" title="대화" n={hits?.msgs.length ?? 0}>
            {hits?.msgs.slice(0, cap(hits.msgs.length)).map((m) => (
              <li key={m.id}>
                <button type="button" className="search-hit" onClick={() => go(m.parent_id ? `room/${m.room_id}/thread/${m.parent_id}` : 'room/' + m.room_id)}>
                  <Avatar p={person(m.sender_id)} size={32} />
                  <span className="grow min0">
                    <small className="muted block">
                      <b>{displayName(person(m.sender_id))}</b> · {roomName(m.room_id)}
                      {m.parent_id && ' · 스레드'}
                    </small>
                    <span className="block">
                      {m.body ? <Mark text={plainText(m.body)} k={k} /> : null}
                      {m.file_name && (
                        <small className="muted block">
                          <Icon name="clip" size={12} /> <Mark text={m.file_name} k={k} />
                        </small>
                      )}
                    </span>
                  </span>
                  <small className="muted">{shortTime(m.created_at)}</small>
                </button>
              </li>
            ))}
          </Section>

          <Section id="doc" title="업무 문서" n={hits?.docs.length ?? 0}>
            {hits?.docs.slice(0, cap(hits.docs.length)).map((d) => (
              <li key={d.task_id + d.title}>
                <button type="button" className="search-hit" onClick={() => go('task/' + d.task_id)}>
                  <Icon name="file" size={18} />
                  <span className="grow min0">
                    <strong>
                      <Mark text={d.title} k={k} />
                    </strong>
                    <small className="muted block ellipsis">
                      업무: {d.task_title ?? '—'}
                      {d.file_name && d.file_name !== d.title && (
                        <>
                          {' · '}
                          <Mark text={d.file_name} k={k} />
                        </>
                      )}
                    </small>
                  </span>
                  <small className="muted">{shortTime(d.at)}</small>
                </button>
              </li>
            ))}
          </Section>

          <Section id="event" title="일정" n={hits?.events.length ?? 0}>
            {hits?.events.slice(0, cap(hits.events.length)).map((e) => (
              <li key={e.id}>
                <button type="button" className="search-hit" onClick={() => go('calendar/' + e.id)}>
                  <Icon name="calendar" size={18} />
                  <span className="grow min0">
                    <strong>
                      <Mark text={e.title} k={k} />
                    </strong>
                    <small className="muted block ellipsis">
                      {dateTime(e.starts_at)} · {roomName(e.room_id)}
                      {e.location && (
                        <>
                          {' · '}
                          <Mark text={e.location} k={k} />
                        </>
                      )}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </Section>
          {busy && <p className="muted small">찾는 중…</p>}
        </>
      )}
    </div>
  );
}
