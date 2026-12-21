import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, errText } from '../supabase';
import { useApprovedPeople, useStore } from '../store';
import { go } from '../router';
import type { Priority, Profile, Task, TaskActivity, TaskComment, TaskStatus } from '../types';
import { Avatar, Body, Empty, Icon, MentionInput, Modal, Spinner, useMentionText } from '../ui';
import { TaskDocs } from './TaskDocs';
import { TaskChecklist } from './TaskChecklist';
import { TaskWatchers, WatcherPicker } from './TaskWatchers';
import {
  awayOf,
  displayName,
  dueInfo,
  fromLocalInput,
  PRIORITY_LABEL,
  shortTime,
  STATUS_LABEL,
  STATUS_ORDER,
  toLocalInput,
} from '../util';

/** from·to: 마지막으로 바뀐 날(updated_at) 기준 조회 기간, ISO 문자열 */
export type TaskFilter = { roomId?: string; assignee?: string; creator?: string; from?: string; to?: string };

/** 조건에 맞는 업무 목록 + 실시간 갱신 */
export function useTasks(f: TaskFilter) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const load = useCallback(async () => {
    let q = supabase.from('tasks').select('*, task_checklist(done)').order('due_at', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false });
    if (f.roomId) q = q.eq('room_id', f.roomId);
    if (f.assignee) q = q.eq('assignee_id', f.assignee);
    if (f.creator) q = q.eq('created_by', f.creator);
    if (f.from) q = q.gte('updated_at', f.from);
    if (f.to) q = q.lt('updated_at', f.to);
    const { data } = await q.limit(500);
    setTasks((data as Task[]) ?? []);
  }, [f.roomId, f.assignee, f.creator, f.from, f.to]);
  useEffect(() => {
    load();
    const ch = supabase
      .channel('tasks-' + JSON.stringify(f))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks', ...(f.roomId ? { filter: `room_id=eq.${f.roomId}` } : {}) },
        load,
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [load, f.roomId]); // eslint-disable-line react-hooks/exhaustive-deps
  return { tasks, reload: load };
}

export async function setStatus(t: Task, status: TaskStatus) {
  const { error } = await supabase.from('tasks').update({ status }).eq('id', t.id);
  if (error) throw error;
}

/** 방 안의 업무 보드 (칸반) */
export function TaskBoard({ roomId, members }: { roomId: string; members: Profile[] }) {
  const { tasks } = useTasks({ roomId });
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <div className="panel wide">
      <div className="panel-head">
        <p className="muted">메시지의 업무 아이콘을 눌러도 바로 업무로 만들 수 있어요.</p>
        <button type="button" className="primary sm" onClick={() => setCreating(true)}>
          <Icon name="plus" size={16} /> 업무 추가
        </button>
      </div>
      {!tasks ? <Spinner /> : <Kanban tasks={tasks} onOpen={setOpenId} />}
      {creating && <TaskForm roomId={roomId} members={members} onClose={() => setCreating(false)} />}
      {openId && <TaskDetail id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

export function Kanban({ tasks, onOpen, showRoom }: { tasks: Task[]; onOpen: (id: string) => void; showRoom?: boolean }) {
  const { toast } = useStore();
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<TaskStatus | null>(null);
  if (!tasks.length)
    return (
      <Empty icon="task" title="업무가 없어요">
        새 업무를 추가하거나, 대화 메시지에서 업무를 만들어 보세요.
      </Empty>
    );
  return (
    <div className="kanban">
      {STATUS_ORDER.map((s) => {
        const col = tasks.filter((t) => t.status === s);
        return (
          <section
            key={s}
            className={'kanban-col s-' + s + (over === s ? ' over' : '')}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(s);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={async () => {
              setOver(null);
              const t = tasks.find((x) => x.id === dragId);
              if (t && t.status !== s) await setStatus(t, s).catch((e) => toast(errText(e)));
            }}
          >
            <h3>
              {STATUS_LABEL[s]} <span className="muted">{col.length}</span>
            </h3>
            <ul>
              {(s === 'done' ? col.slice(0, 30) : col).map((t) => (
                <li key={t.id} draggable onDragStart={() => setDragId(t.id)} onDragEnd={() => setDragId(null)}>
                  <TaskCard t={t} onOpen={() => onOpen(t.id)} showRoom={showRoom} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function TaskCard({ t, onOpen, showRoom }: { t: Task; onOpen: () => void; showRoom?: boolean }) {
  const { person, rooms } = useStore();
  const due = dueInfo(t.due_at, t.status === 'done');
  const assignee = person(t.assignee_id);
  const room = rooms.find((r) => r.id === t.room_id);
  return (
    <button type="button" className={'task-card p-' + t.priority} onClick={onOpen}>
      <span className="task-title">{t.title}</span>
      {((t.priority === 'high' || t.priority === 'urgent') || due || !!t.task_checklist?.length) && (
        <span className="task-meta">
          {(t.priority === 'high' || t.priority === 'urgent') && <span className={'tag p-' + t.priority}>{PRIORITY_LABEL[t.priority]}</span>}
          {due && <span className={'due ' + due.tone}>{due.text}</span>}
          {!!t.task_checklist?.length && (
            <span className={'check-count' + (t.task_checklist.every((c) => c.done) ? ' full' : '')} title="세부 할 일">
              <Icon name="check" size={12} /> {t.task_checklist.filter((c) => c.done).length}/{t.task_checklist.length}
            </span>
          )}
        </span>
      )}
      {/* 아래 줄: 위치(왼쪽) · 담당자(오른쪽) — 카드마다 같은 자리 */}
      <span className="task-foot">
        {showRoom ? <span className="muted small ellipsis">{room ? (room.kind === 'dm' ? room.dm_user?.name : room.name) : '개인'}</span> : <span />}
        <span className="assignee">
          {assignee ? (
            <>
              <Avatar p={assignee} size={22} />
              <small>{displayName(assignee)}</small>
            </>
          ) : (
            <small className="muted">담당자 없음</small>
          )}
        </span>
      </span>
    </button>
  );
}

// ── 업무 만들기 ──────────────────────────────────────
export function TaskForm({
  roomId,
  members,
  initial,
  onClose,
  chooseRoom,
}: {
  roomId?: string | null;
  members?: Profile[];
  initial?: Partial<Task>;
  onClose: () => void;
  chooseRoom?: boolean;
}) {
  const { me, rooms, toast } = useStore();
  const everyone = useApprovedPeople();
  const [room, setRoom] = useState<string>(roomId ?? '');
  const [roomMembers, setRoomMembers] = useState<Profile[] | null>(members ?? null);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [desc, setDesc] = useState(initial?.description ?? '');
  const [assignee, setAssignee] = useState(initial?.assignee_id ?? '');
  const [due, setDue] = useState(toLocalInput(initial?.due_at));
  const [priority, setPriority] = useState<Priority>(initial?.priority ?? 'normal');
  const [watchers, setWatchers] = useState<string[]>([]);
  const [watchDepts, setWatchDepts] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { person } = useStore();

  // 방을 고르면 그 방 멤버 중에서만 담당자를 고른다
  useEffect(() => {
    if (!chooseRoom) return;
    if (!room) return setRoomMembers(null);
    supabase
      .from('room_members')
      .select('user_id')
      .eq('room_id', room)
      .then(({ data }) => setRoomMembers((data ?? []).map((m: { user_id: string }) => person(m.user_id)).filter(Boolean) as Profile[]));
  }, [room, chooseRoom, person]);

  const candidates = room ? roomMembers ?? [] : everyone;

  const submit = async () => {
    setBusy(true);
    setErr(null);
    const { data, error } = await supabase
      .from('tasks')
      .insert({
        room_id: room || null,
        title: title.trim(),
        description: desc.trim(),
        assignee_id: assignee || null,
        due_at: fromLocalInput(due),
        priority,
        source_message_id: initial?.source_message_id ?? null,
      })
      .select()
      .single();
    if (error) {
      setErr(errText(error));
      return setBusy(false);
    }
    const cc = watchers.filter((w) => w !== assignee && w !== me.id);
    if (cc.length) {
      const { error: wErr } = await supabase.from('task_watchers').insert(cc.map((user_id) => ({ task_id: (data as Task).id, user_id })));
      if (wErr) toast('참조자를 넣지 못했어요: ' + errText(wErr));
    }
    if (watchDepts.length) {
      const { error: dErr } = await supabase.from('task_watch_depts').insert(watchDepts.map((department) => ({ task_id: (data as Task).id, department })));
      if (dErr) toast('부서 참조를 넣지 못했어요: ' + errText(dErr));
    }
    toast(assignee && assignee !== me.id ? `${displayName(person(assignee))}님에게 업무를 맡겼어요.` : '업무를 추가했어요.');
    onClose();
    if (chooseRoom) go('task/' + (data as Task).id);
  };

  const quick = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(18, 0, 0, 0);
    setDue(toLocalInput(d.toISOString()));
  };

  return (
    <Modal
      title="업무 만들기"
      onClose={onClose}
      footer={
        <>
          {err && <p className="error grow">{err}</p>}
          <button type="button" className="ghost" onClick={onClose}>
            취소
          </button>
          <button type="button" className="primary" disabled={busy || !title.trim()} onClick={submit}>
            {assignee && assignee !== me.id ? '업무 맡기기' : '추가'}
          </button>
        </>
      }
    >
      {chooseRoom && (
        <label className="field">
          <span>어디의 업무인가요</span>
          <select
            value={room}
            onChange={(e) => {
              setRoom(e.target.value);
              setAssignee('');
            }}
          >
            <option value="">개인 업무 (나와 담당자만 봄)</option>
            {rooms
              .filter((r) => r.kind === 'group')
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
          </select>
        </label>
      )}
      <label className="field">
        <span>업무 제목</span>
        <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} autoFocus placeholder="예: 2학기 시간표 초안 검토" />
      </label>
      <label className="field">
        <span>내용 (선택)</span>
        <textarea rows={4} value={desc} maxLength={4000} onChange={(e) => setDesc(e.target.value)} />
      </label>
      <div className="grid2">
        <label className="field">
          <span>담당자</span>
          <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">정하지 않음</option>
            <option value={me.id}>나</option>
            {candidates
              .filter((p) => p.id !== me.id)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {displayName(p)}
                  {p.department ? ` (${p.department})` : ''}
                  {awayOf(p) ? ` · ${awayOf(p)!.label}${awayOf(p)!.period ? ' ' + awayOf(p)!.period : ''}` : ''}
                </option>
              ))}
          </select>
          {assignee && awayOf(person(assignee)) && (
            <small className="hint-text">
              {displayName(person(assignee))}님은 지금 {awayOf(person(assignee))!.text}
            </small>
          )}
        </label>
        <label className="field">
          <span>중요도</span>
          <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
            {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="field">
        <span>마감</span>
        <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
      </label>
      <div className="row wrap">
        <button type="button" className="chip" onClick={() => quick(0)}>
          오늘 18시
        </button>
        <button type="button" className="chip" onClick={() => quick(1)}>
          내일
        </button>
        <button type="button" className="chip" onClick={() => quick(7)}>
          일주일 뒤
        </button>
        {due && (
          <button type="button" className="chip" onClick={() => setDue('')}>
            마감 없음
          </button>
        )}
      </div>
      <div className="field">
        <span>
          참조자 (선택) <small className="muted">진행 상황·댓글·문서 알림을 받고, 업무를 볼 수 있어요</small>
        </span>
        <WatcherPicker
          selected={watchers}
          depts={watchDepts}
          onAddDept={(d) => setWatchDepts((w) => [...w, d])}
          onRemoveDept={(d) => setWatchDepts((w) => w.filter((x) => x !== d))}
          onAdd={(id) => setWatchers((w) => [...w, id])}
          onRemove={(id) => setWatchers((w) => w.filter((x) => x !== id))}
          exclude={[me.id, assignee].filter(Boolean)}
        />
      </div>
      {assignee && assignee !== me.id && <p className="hint">담당자에게 바로 알림이 가고, 마감 하루 전에 다시 알려 줘요.</p>}
    </Modal>
  );
}

// ── 업무 상세 ──────────────────────────────────────
const ACT_LABEL: Record<string, string> = {
  created: '업무를 만들었어요',
  assigned: '담당자를 바꿨어요',
  status: '단계를 바꿨어요',
  due: '마감을 바꿨어요',
  priority: '중요도를 바꿨어요',
  file: '문서를 올렸어요',
  watch: '참조자를 넣었어요',
};

export function TaskDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { me, person, rooms, toast } = useStore();
  const everyone = useApprovedPeople();
  const [t, setT] = useState<Task | null | undefined>(undefined);
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [acts, setActs] = useState<TaskActivity[]>([]);
  const [members, setMembers] = useState<Profile[]>([]);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  // 오른쪽 칸(단계·담당자·마감·중요도)은 고친 뒤 '저장'을 눌러야 반영된다
  const [draft, setDraft] = useState<Pick<Task, 'status' | 'assignee_id' | 'due_at' | 'priority'> | null>(null);
  const [saving, setSaving] = useState(false);
  const box = useMentionText();

  const load = useCallback(async () => {
    const [{ data: task }, { data: cs }, { data: as }] = await Promise.all([
      supabase.from('tasks').select('*').eq('id', id).maybeSingle(),
      supabase.from('task_comments').select('*').eq('task_id', id).order('created_at'),
      supabase.from('task_activity').select('*').eq('task_id', id).order('created_at'),
    ]);
    setT(task as Task | null);
    setComments((cs as TaskComment[]) ?? []);
    setActs((as as TaskActivity[]) ?? []);
  }, [id]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('task-' + id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: `id=eq.${id}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_comments', filter: `task_id=eq.${id}` }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [id, load]);

  useEffect(() => {
    if (!t?.room_id) return setMembers(everyone);
    supabase
      .from('room_members')
      .select('user_id')
      .eq('room_id', t.room_id)
      .then(({ data }) => setMembers((data ?? []).map((m: { user_id: string }) => person(m.user_id)).filter(Boolean) as Profile[]));
  }, [t?.room_id, person, everyone]);

  const timeline = useMemo(
    () =>
      [
        ...comments.map((c) => ({ kind: 'c' as const, at: c.created_at, c })),
        ...acts.filter((a) => a.kind !== 'created').map((a) => ({ kind: 'a' as const, at: a.created_at, a })),
      ].sort((x, y) => x.at.localeCompare(y.at)),
    [comments, acts],
  );
  // 기록이 길어지면 최근 8개만 보이고 나머지는 '더 보기'로
  const [showAll, setShowAll] = useState(false);
  const [onlyComments, setOnlyComments] = useState(false);
  const shown = onlyComments ? timeline.filter((x) => x.kind === 'c') : timeline;
  const RECENT = 8;
  const hidden = showAll ? 0 : Math.max(0, shown.length - RECENT);
  const visible = shown.slice(hidden);

  if (t === undefined)
    return (
      <Modal title="업무" onClose={onClose}>
        <Spinner />
      </Modal>
    );
  if (t === null)
    return (
      <Modal title="업무" onClose={onClose}>
        <Empty icon="task" title="볼 수 없는 업무예요">
          지워졌거나 내가 볼 수 없는 방의 업무예요.
        </Empty>
      </Modal>
    );

  const patch = async (p: Partial<Task>, done = '저장했어요.') => {
    const { error } = await supabase.from('tasks').update(p).eq('id', t.id);
    if (error) {
      toast(errText(error));
      return false;
    }
    toast(done);
    load();
    return true;
  };
  const side = draft ?? { status: t.status, assignee_id: t.assignee_id, due_at: t.due_at, priority: t.priority };
  const edit = (p: Partial<typeof side>) => setDraft({ ...side, ...p });
  const sameTime = (a: string | null, b: string | null) => (a && b ? new Date(a).getTime() === new Date(b).getTime() : a === b);
  const dirty =
    !!draft &&
    (draft.status !== t.status || draft.assignee_id !== t.assignee_id || draft.priority !== t.priority || !sameTime(draft.due_at, t.due_at));
  const saveSide = async () => {
    if (!draft) return;
    setSaving(true);
    const p: Partial<Task> = {};
    if (draft.status !== t.status) p.status = draft.status;
    if (draft.assignee_id !== t.assignee_id) p.assignee_id = draft.assignee_id;
    if (draft.priority !== t.priority) p.priority = draft.priority;
    if (!sameTime(draft.due_at, t.due_at)) p.due_at = draft.due_at;
    const ok = await patch(p);
    setSaving(false);
    if (ok) setDraft(null);
  };
  const room = rooms.find((r) => r.id === t.room_id);
  const creator = person(t.created_by);
  const assignee = person(t.assignee_id);
  const iAmAssignee = t.assignee_id === me.id;
  const iAmCreator = t.created_by === me.id;
  // 참조자로만 볼 수 있는 업무는 읽기·댓글만
  const canEdit = t.room_id ? rooms.some((r) => r.id === t.room_id) : iAmCreator || iAmAssignee;
  const due = dueInfo(t.due_at, t.status === 'done');

  // 지금 단계에서 내가 할 수 있는 다음 일
  const next: { label: string; to: TaskStatus; tone?: string }[] = [];
  if (t.status === 'todo') next.push({ label: '시작하기', to: 'doing' });
  if (t.status === 'doing')
    next.push(iAmCreator && (!t.assignee_id || iAmAssignee) ? { label: '완료', to: 'done' } : { label: '검토 요청', to: 'review' });
  if (t.status === 'review' && (iAmCreator || me.role === 'admin')) {
    next.push({ label: '승인하고 완료', to: 'done' });
    next.push({ label: '다시 요청', to: 'doing', tone: 'ghost' });
  }
  if (t.status === 'review' && !iAmCreator) next.push({ label: '검토 취소', to: 'doing', tone: 'ghost' });
  if (t.status === 'done') next.push({ label: '다시 열기', to: 'doing', tone: 'ghost' });
  if (!canEdit) next.length = 0; // 참조자는 단계 버튼 없음

  const sendComment = async () => {
    const body = box.encode();
    if (!body) return;
    const { error } = await supabase.from('task_comments').insert({ task_id: t.id, body });
    if (error) return toast(errText(error));
    box.reset();
    load();
  };

  return (
    <Modal
      title="업무"
      onClose={() => {
        if (dirty && !window.confirm('저장하지 않은 변경이 있어요. 저장하지 않고 닫을까요?')) return;
        onClose();
      }}
      wide
    >
      <div className="task-detail">
        <div className="task-main">
          <div className="stepper" aria-label="진행 단계">
            {STATUS_ORDER.map((s, i) => (
              <span key={s} className={'step' + (s === t.status ? ' on' : '') + (STATUS_ORDER.indexOf(t.status) > i ? ' past' : '')}>
                {STATUS_LABEL[s]}
              </span>
            ))}
          </div>
          {editing ? (
            <div className="edit-box">
              <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
              <textarea rows={5} value={desc} maxLength={4000} onChange={(e) => setDesc(e.target.value)} />
              <div className="row end">
                <button type="button" className="ghost sm" onClick={() => setEditing(false)}>
                  취소
                </button>
                <button
                  type="button"
                  className="primary sm"
                  disabled={!title.trim()}
                  onClick={async () => {
                    if (await patch({ title: title.trim(), description: desc.trim() })) setEditing(false);
                  }}
                >
                  저장
                </button>
              </div>
            </div>
          ) : (
            <>
              <h2 className="task-h">
                {t.title}
                {canEdit && <button
                  type="button"
                  className="icon-btn sm"
                  aria-label="제목·내용 수정"
                  onClick={() => {
                    setTitle(t.title);
                    setDesc(t.description);
                    setEditing(true);
                  }}
                >
                  <Icon name="edit" size={16} />
                </button>}
              </h2>
              {t.description ? <p className="pre">{t.description}</p> : <p className="muted">내용 없음</p>}
            </>
          )}
          <div className="row wrap gap">
            {next.map((n) => (
              <button key={n.label} type="button" className={n.tone ?? 'primary'} onClick={() => {
                  setDraft(null);
                  patch({ status: n.to }, `'${STATUS_LABEL[n.to]}' 단계로 바꿨어요.`);
                }}>
                {n.label}
              </button>
            ))}
          </div>

          <TaskChecklist taskId={t.id} readOnly={!canEdit} />

          <TaskDocs task={t} onChange={load} readOnly={!canEdit} />

          <div className="tl-head">
            <h3 className="sub-h">댓글·기록</h3>
            <div className="seg sm" role="radiogroup" aria-label="보기">
              <button type="button" role="radio" aria-checked={!onlyComments} className={!onlyComments ? 'on' : ''} onClick={() => setOnlyComments(false)}>
                전체 {timeline.length}
              </button>
              <button type="button" role="radio" aria-checked={onlyComments} className={onlyComments ? 'on' : ''} onClick={() => setOnlyComments(true)}>
                댓글 {comments.length}
              </button>
            </div>
          </div>
          <ul className="timeline">
            {shown.length === 0 && <li className="muted">아직 댓글이 없어요.</li>}
            {hidden > 0 && (
              <li>
                <button type="button" className="link small" onClick={() => setShowAll(true)}>
                  이전 기록 {hidden}개 더 보기
                </button>
              </li>
            )}
            {visible.map((x) =>
              x.kind === 'c' ? (
                <li key={'c' + x.c.id} className="tl-comment">
                  <Avatar p={person(x.c.author_id)} size={28} />
                  <div className="grow min0">
                    <div className="msg-meta">
                      <strong>{displayName(person(x.c.author_id))}</strong>
                      <time className="muted small">{shortTime(x.c.created_at)}</time>
                      {x.c.author_id === me.id && (
                        <button
                          type="button"
                          className="link small push"
                          onClick={async () => {
                            await supabase.from('task_comments').delete().eq('id', x.c.id);
                            load();
                          }}
                        >
                          삭제
                        </button>
                      )}
                    </div>
                    <p className="pre">
                      <Body text={x.c.body} meId={me.id} />
                    </p>
                  </div>
                </li>
              ) : (
                <li key={'a' + x.a.id} className="tl-act muted small">
                  <Icon name="clock" size={14} /> {displayName(person(x.a.actor_id))}님이 {ACT_LABEL[x.a.kind] ?? x.a.kind}
                  {x.a.detail && x.a.kind !== 'priority' && ` · ${x.a.detail}`}
                  {x.a.kind === 'priority' && ` · ${PRIORITY_LABEL[x.a.detail as Priority] ?? x.a.detail}`} · {shortTime(x.a.created_at)}
                </li>
              ),
            )}
          </ul>
          <div className="comment-box">
            <MentionInput
              state={box}
              candidates={members.filter((p) => p.id !== me.id)}
              placeholder="댓글 · @로 사람 부르기"
              onSubmit={sendComment}
              rows={2}
            />
            <button type="button" className="primary sm" onClick={sendComment} disabled={!box.text.trim()}>
              등록
            </button>
          </div>
        </div>

        <aside className="task-side">
          {!canEdit && <p className="hint">참조로 받은 업무예요. 읽기와 댓글만 할 수 있어요.</p>}
          <fieldset className="plain-fieldset" disabled={!canEdit}>
          <label className="field">
            <span>단계</span>
            <select value={side.status} onChange={(e) => edit({ status: e.target.value as TaskStatus })}>
              {STATUS_ORDER.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>담당자</span>
            <select value={side.assignee_id ?? ''} onChange={(e) => edit({ assignee_id: e.target.value || null })}>
              <option value="">정하지 않음</option>
              {members.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id === me.id ? '나' : displayName(p)}
                </option>
              ))}
              {assignee && !members.some((p) => p.id === assignee.id) && <option value={assignee.id}>{displayName(assignee)}</option>}
            </select>
          </label>
          <label className="field">
            <span>마감 {due && <em className={'due ' + due.tone}>{due.tone === 'late' ? '지남' : due.tone === 'soon' ? '오늘까지' : ''}</em>}</span>
            <input type="datetime-local" value={toLocalInput(side.due_at)} onChange={(e) => edit({ due_at: fromLocalInput(e.target.value) })} />
          </label>
          <label className="field">
            <span>중요도</span>
            <select value={side.priority} onChange={(e) => edit({ priority: e.target.value as Priority })}>
              {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
          </fieldset>
          {canEdit && <div className={'side-save' + (dirty ? ' on' : '')}>
            {dirty ? <small className="hint-text">바뀐 내용이 있어요. 저장을 눌러야 반영돼요.</small> : <small className="muted">고친 뒤 저장을 누르세요.</small>}
            <div className="row">
              <button type="button" className="ghost sm" disabled={!dirty || saving} onClick={() => setDraft(null)}>
                되돌리기
              </button>
              <button type="button" className="primary sm grow" disabled={!dirty || saving} onClick={saveSide}>
                {saving ? '저장 중…' : '저장'}
              </button>
            </div>
          </div>}
          {/* 참조자는 바로 저장되므로 저장 상자 아래에 따로 둔다 */}
          <div className="side-sep" />
          <TaskWatchers task={t} canEdit={canEdit} />
          <dl className="facts">
            <dt>요청한 사람</dt>
            <dd>
              <Avatar p={creator} size={20} /> {displayName(creator)}
            </dd>
            <dt>위치</dt>
            <dd>
              {room ? (
                <a href={'#/room/' + room.id + '/tasks'} onClick={onClose}>
                  {room.kind === 'dm' ? room.dm_user?.name : room.name}
                </a>
              ) : (
                '개인 업무'
              )}
            </dd>
            {t.source_message_id && room && (
              <>
                <dt>원본 메시지</dt>
                <dd>
                  <a href={`#/room/${room.id}/thread/${t.source_message_id}`} onClick={onClose}>
                    대화에서 보기
                  </a>
                </dd>
              </>
            )}
            <dt>만든 날</dt>
            <dd>{shortTime(t.created_at)}</dd>
            {t.completed_at && (
              <>
                <dt>완료</dt>
                <dd>{shortTime(t.completed_at)}</dd>
              </>
            )}
          </dl>
          {(iAmCreator || me.role === 'admin') && (
            <button
              type="button"
              className="danger-btn sm"
              onClick={async () => {
                if (!window.confirm('이 업무를 지울까요? 댓글과 기록도 함께 지워져요.')) return;
                const { error } = await supabase.from('tasks').delete().eq('id', t.id);
                if (error) return toast(errText(error));
                onClose();
              }}
            >
              <Icon name="trash" size={16} /> 업무 삭제
            </button>
          )}
        </aside>
      </div>
    </Modal>
  );
}
