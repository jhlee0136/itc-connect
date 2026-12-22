import { useEffect, useMemo, useState } from 'react';
import { useApprovedPeople, useStore } from '../store';
import { go } from '../router';
import type { Priority, Task, TaskStatus } from '../types';
import { Avatar, Empty, Icon, Spinner } from '../ui';
import { Kanban, setStatus, TaskDetail, TaskForm, useTasks } from '../components/Tasks';
import { ProjectManager, ProjectTag, projectOf, useProjects } from '../components/TaskProjects';
import { canSeeDashboard, displayName, dueInfo, PRIORITY_LABEL, STATUS_LABEL, STATUS_ORDER } from '../util';
import { errText } from '../supabase';

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const dayStart = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

type View = 'board' | 'list';
type Scope = 'all' | 'mine' | 'asked' | 'cc';
type DueF = '' | 'late' | 'today' | 'week' | 'none';
type Sort = 'due' | 'updated' | 'priority' | 'created';
/** '' = 전체, 'none' = 분류 없음, 그 밖에는 분류 id */
type ProjF = string;

const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
const SCOPES: [Scope, string][] = [
  ['all', '전체'],
  ['mine', '내가 맡은'],
  ['asked', '내가 요청한'],
  ['cc', '참조'],
];

/** 고른 보기·정렬·범위는 다음에 열어도 그대로 */
function useSaved<T extends string>(key: string, init: T) {
  const [v, setV] = useState<T>(() => (localStorage.getItem('tasks.' + key) as T | null) ?? init);
  useEffect(() => localStorage.setItem('tasks.' + key, v), [key, v]);
  return [v, setV] as const;
}

export default function TasksPage({ openId }: { openId?: string }) {
  const { me } = useStore();
  const people = useApprovedPeople();
  const projects = useProjects();
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState(false);

  const [view, setView] = useSaved<View>('view', 'board');
  const [sort, setSort] = useSaved<Sort>('sort', 'due');
  const [scope, setScope] = useSaved<Scope>('scope', 'all');
  const [proj, setProj] = useSaved<ProjF>('project', '');
  const [q, setQ] = useState('');
  const [assignee, setAssignee] = useState('');
  const [prio, setPrio] = useState<'' | Priority>('');
  const [dueF, setDueF] = useState<DueF>('');
  const [hideDone, setHideDone] = useSaved<'0' | '1'>('hideDone', '0');
  // 휴대폰: 검색칸만 보이고 나머지 필터는 '필터' 버튼으로 펼친다
  const [moreFilters, setMoreFilters] = useState(false);

  const [period, setPeriod] = useState<string>('30');
  const [range, setRange] = useState(() => ({ from: ymd(addDays(new Date(), -30)), to: ymd(new Date()) }));
  const filter = useMemo(() => {
    if (period === 'all') return {};
    if (period === 'custom') {
      if (!range.from || !range.to) return {};
      return { from: dayStart(range.from).toISOString(), to: addDays(dayStart(range.to), 1).toISOString() };
    }
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return { from: addDays(d, -Number(period)).toISOString() };
  }, [period, range.from, range.to]);
  const { tasks } = useTasks(filter);

  // 보관했거나 지워진 분류를 골라 두었으면 전체로
  useEffect(() => {
    if (proj && proj !== 'none' && projects && !projects.some((p) => p.id === proj)) setProj('');
  }, [proj, projects, setProj]);

  const inScope = (t: Task) =>
    scope === 'mine'
      ? t.assignee_id === me.id
      : scope === 'asked'
        ? t.created_by === me.id
        : scope === 'cc'
          ? t.assignee_id !== me.id && t.created_by !== me.id
          : true;
  const inProj = (t: Task) => (proj === '' ? true : proj === 'none' ? !t.project_id : t.project_id === proj);

  // 범위·분류까지만 거른 업무 (요약 숫자와 분류 막대 개수에 쓴다)
  const base = useMemo(() => (tasks ?? []).filter(inScope), [tasks, scope, me.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const scoped = useMemo(() => base.filter(inProj), [base, proj]); // eslint-disable-line react-hooks/exhaustive-deps

  const now = Date.now();
  const dueAt = (t: Task) => (t.due_at ? new Date(t.due_at).getTime() : null);
  const endOfToday = new Date().setHours(23, 59, 59, 999);
  const endOfWeek = (() => {
    const d = new Date();
    d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); // 이번 주 일요일
    return d.setHours(23, 59, 59, 999);
  })();
  const matchDue = (t: Task, f: DueF) => {
    const d = dueAt(t);
    if (f === 'none') return d === null;
    if (t.status === 'done' || d === null) return f === '';
    if (f === 'late') return d < now;
    if (f === 'today') return d >= now && d <= endOfToday;
    if (f === 'week') return d >= now && d <= endOfWeek;
    return true;
  };

  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    const list = scoped.filter(
      (t) =>
        (!k || t.title.toLowerCase().includes(k) || t.description.toLowerCase().includes(k)) &&
        (!assignee || (assignee === 'none' ? !t.assignee_id : t.assignee_id === assignee)) &&
        (!prio || t.priority === prio) &&
        matchDue(t, dueF),
    );
    const by = {
      due: (a: Task, b: Task) => (dueAt(a) ?? Infinity) - (dueAt(b) ?? Infinity) || b.created_at.localeCompare(a.created_at),
      updated: (a: Task, b: Task) => b.updated_at.localeCompare(a.updated_at),
      priority: (a: Task, b: Task) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || (dueAt(a) ?? Infinity) - (dueAt(b) ?? Infinity),
      created: (a: Task, b: Task) => b.created_at.localeCompare(a.created_at),
    }[sort];
    return [...list].sort(by);
  }, [scoped, q, assignee, prio, dueF, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  const sum = useMemo(() => {
    const open = scoped.filter((t) => t.status !== 'done');
    return {
      open: open.length,
      late: open.filter((t) => matchDue(t, 'late')).length,
      today: open.filter((t) => matchDue(t, 'today')).length,
      review: open.filter((t) => t.created_by === me.id && t.status === 'review').length,
    };
  }, [scoped, me.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const openIn = (f: (t: Task) => boolean) => base.filter((t) => t.status !== 'done' && f(t)).length;
  const activeProjects = (projects ?? []).filter((p) => !p.archived);
  const filtered = !!(q.trim() || assignee || prio || dueF);
  const reset = () => {
    setQ('');
    setAssignee('');
    setPrio('');
    setDueF('');
  };
  // 요약 숫자를 누르면 그 조건으로 거른다
  const quick = (f: 'open' | 'late' | 'today' | 'review') => {
    reset();
    if (f === 'late' || f === 'today') setDueF(f);
    if (f === 'review') {
      setScope('asked');
      setView('list');
      setHideDone('1');
    }
  };
  const listRows = hideDone === '1' ? shown.filter((t) => t.status !== 'done') : shown;
  const emptyText = filtered || scope !== 'all' || proj ? '조건에 맞는 업무가 없어요. 필터를 바꿔 보세요.' : undefined;

  return (
    <div className="page">
      <header className="page-head">
        <h1>업무</h1>
        <div className="row head-actions">
          {canSeeDashboard(me) && (
            <button type="button" className="ghost" onClick={() => go('dashboard')} title="담당자별 업무량·지연 업무">
              <Icon name="poll" size={18} /> <span>현황</span>
            </button>
          )}
          <button type="button" className="ghost" onClick={() => setManaging(true)}>
            <Icon name="flag" size={18} /> <span>분류 관리</span>
          </button>
          <button type="button" className="primary" onClick={() => setCreating(true)}>
            <Icon name="plus" size={18} /> 새 업무
          </button>
        </div>
      </header>

      {/* 분류 막대 */}
      <nav className="proj-bar" aria-label="업무 분류">
        <button type="button" className={'chip' + (proj === '' ? ' on' : '')} onClick={() => setProj('')}>
          전체 <small>{openIn(() => true)}</small>
        </button>
        {activeProjects.map((p) => (
          <button key={p.id} type="button" className={'chip proj-chip pc-' + p.color + (proj === p.id ? ' on' : '')} onClick={() => setProj(p.id)} title={p.description || p.name}>
            <i aria-hidden="true" />
            {p.name} <small>{openIn((t) => t.project_id === p.id)}</small>
          </button>
        ))}
        <button type="button" className={'chip' + (proj === 'none' ? ' on' : '')} onClick={() => setProj('none')}>
          분류 없음 <small>{openIn((t) => !t.project_id)}</small>
        </button>
        <button type="button" className="chip dashed" onClick={() => setManaging(true)}>
          <Icon name="plus" size={14} /> 분류
        </button>
      </nav>

      <div className="stats">
        <button type="button" className="stat" onClick={() => quick('open')}>
          <b>{sum.open}</b>
          <span>진행할 업무</span>
        </button>
        <button type="button" className={'stat' + (sum.late ? ' late' : '') + (dueF === 'late' ? ' on' : '')} onClick={() => quick('late')}>
          <b>{sum.late}</b>
          <span>마감 지남</span>
        </button>
        <button type="button" className={'stat' + (sum.today ? ' soon' : '') + (dueF === 'today' ? ' on' : '')} onClick={() => quick('today')}>
          <b>{sum.today}</b>
          <span>오늘 마감</span>
        </button>
        <button type="button" className={'stat' + (sum.review ? ' review' : '')} onClick={() => quick('review')}>
          <b>{sum.review}</b>
          <span>내 검토 대기</span>
        </button>
      </div>

      {/* 범위 · 보기 전환 */}
      <div className="task-bar">
        <div className="seg" role="radiogroup" aria-label="범위">
          {SCOPES.map(([s, label]) => (
            <button key={s} type="button" role="radio" aria-checked={scope === s} className={scope === s ? 'on' : ''} onClick={() => setScope(s)}>
              {label}
            </button>
          ))}
        </div>
        <div className="seg" role="radiogroup" aria-label="보기">
          <button type="button" role="radio" aria-checked={view === 'board'} className={view === 'board' ? 'on' : ''} onClick={() => setView('board')}>
            <Icon name="board" size={16} /> 보드
          </button>
          <button type="button" role="radio" aria-checked={view === 'list'} className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>
            <Icon name="list" size={16} /> 목록
          </button>
        </div>
      </div>

      {/* 필터 */}
      <div className={'filter-bar' + (moreFilters ? ' open' : '')}>
        <label className="search-box">
          <Icon name="search" size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="업무 제목·내용 찾기" aria-label="업무 찾기" />
        </label>
        <button
          type="button"
          className={'ghost filter-toggle' + (assignee || prio || dueF ? ' set' : '')}
          aria-expanded={moreFilters}
          onClick={() => setMoreFilters(!moreFilters)}
        >
          <Icon name="flag" size={16} /> 필터{[assignee, prio, dueF].filter(Boolean).length ? ` ${[assignee, prio, dueF].filter(Boolean).length}` : ''}
        </button>
        <select value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="담당자" className={assignee ? 'set' : ''}>
          <option value="">담당자 전체</option>
          <option value={me.id}>나</option>
          <option value="none">담당자 없음</option>
          {people
            .filter((p) => p.id !== me.id)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {displayName(p)}
                {p.department ? ` (${p.department})` : ''}
              </option>
            ))}
        </select>
        <select value={prio} onChange={(e) => setPrio(e.target.value as '' | Priority)} aria-label="중요도" className={prio ? 'set' : ''}>
          <option value="">중요도 전체</option>
          {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABEL[p]}
            </option>
          ))}
        </select>
        <select value={dueF} onChange={(e) => setDueF(e.target.value as DueF)} aria-label="마감" className={dueF ? 'set' : ''}>
          <option value="">마감 전체</option>
          <option value="late">마감 지남</option>
          <option value="today">오늘 마감</option>
          <option value="week">이번 주 마감</option>
          <option value="none">마감 없음</option>
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="정렬">
          <option value="due">마감 빠른 순</option>
          <option value="priority">중요도 순</option>
          <option value="updated">최근 바뀐 순</option>
          <option value="created">최근 만든 순</option>
        </select>
        {filtered && (
          <button type="button" className="link small" onClick={reset}>
            필터 지우기
          </button>
        )}
      </div>

      <div className="period-bar">
        <label className="period-pick">
          <Icon name="calendar" size={16} />
          <span>조회 기간</span>
          <select value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="조회 기간">
            <option value="30">최근 30일</option>
            <option value="90">최근 3개월</option>
            <option value="180">최근 6개월</option>
            <option value="365">최근 1년</option>
            <option value="all">전체</option>
            <option value="custom">직접 지정</option>
          </select>
        </label>
        {period === 'custom' && (
          <span className="period-range">
            <input type="date" value={range.from} max={range.to} onChange={(e) => setRange({ ...range, from: e.target.value })} aria-label="시작일" />
            <span className="muted">~</span>
            <input type="date" value={range.to} min={range.from} onChange={(e) => setRange({ ...range, to: e.target.value })} aria-label="종료일" />
          </span>
        )}
        <small className="muted period-note">마지막으로 바뀐 날 기준</small>
        {view === 'list' && (
          <label className="check-line push">
            <input type="checkbox" checked={hideDone === '1'} onChange={(e) => setHideDone(e.target.checked ? '1' : '0')} />
            완료 숨기기
          </label>
        )}
        <small className="muted push-if-board">{shown.length}건</small>
      </div>

      {!tasks ? (
        <Spinner />
      ) : view === 'board' ? (
        <Kanban tasks={shown} onOpen={(id) => go('task/' + id)} emptyText={emptyText} />
      ) : (
        <TaskList tasks={listRows} emptyText={emptyText} />
      )}

      {creating && <TaskForm initial={proj && proj !== 'none' ? { project_id: proj } : undefined} onClose={() => setCreating(false)} />}
      {managing && <ProjectManager tasks={tasks ?? []} onClose={() => setManaging(false)} />}
      {openId && <TaskDetail id={openId} onClose={() => go('tasks')} />}
    </div>
  );
}

/** 목록 보기: 한 줄에 단계·제목·분류·담당자·마감·중요도 */
function TaskList({ tasks, emptyText }: { tasks: Task[]; emptyText?: string }) {
  const { me, person, rooms, toast } = useStore();
  const projects = useProjects();
  if (!tasks.length)
    return (
      <Empty icon="task" title="업무가 없어요">
        {emptyText ?? '새 업무를 추가해 보세요.'}
      </Empty>
    );
  return (
    <div className="task-table" role="table" aria-label="업무 목록">
      <div className="tt-row tt-head" role="row">
        <span role="columnheader">단계</span>
        <span role="columnheader">업무</span>
        <span role="columnheader">담당자</span>
        <span role="columnheader">마감</span>
        <span role="columnheader">중요도</span>
      </div>
      {tasks.map((t) => {
        const due = dueInfo(t.due_at, t.status === 'done');
        const a = person(t.assignee_id);
        const p = projectOf(projects, t.project_id);
        const canEdit = t.created_by === me.id || t.assignee_id === me.id || (!!t.room_id && rooms.some((r) => r.id === t.room_id));
        const checks = t.task_checklist ?? [];
        return (
          <div key={t.id} className={'tt-row p-' + t.priority + (t.status === 'done' ? ' done' : '')} role="row" onClick={() => go('task/' + t.id)}>
            <span role="cell" onClick={(e) => e.stopPropagation()}>
              <select
                className={'status-pill s-' + t.status}
                value={t.status}
                disabled={!canEdit}
                aria-label={t.title + ' 단계'}
                onChange={(e) => setStatus(t, e.target.value as TaskStatus).catch((er) => toast(errText(er)))}
              >
                {STATUS_ORDER.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </span>
            <span role="cell" className="tt-title min0">
              {p && (
                <span className="tt-tag">
                  <ProjectTag p={p} small />
                </span>
              )}
              <a href={'#/task/' + t.id} className="ellipsis" onClick={(e) => e.stopPropagation()}>
                {t.title}
              </a>
              <span className="tt-sub">
                {!!checks.length && (
                  <span className={'check-count' + (checks.every((c) => c.done) ? ' full' : '')} title="세부 할 일">
                    <Icon name="check" size={12} /> {checks.filter((c) => c.done).length}/{checks.length}
                  </span>
                )}
              </span>
            </span>
            <span role="cell" className="tt-person min0">
              {a ? (
                <>
                  <Avatar p={a} size={22} />
                  <small className="ellipsis">{a.id === me.id ? '나' : displayName(a)}</small>
                </>
              ) : (
                <small className="muted">없음</small>
              )}
            </span>
            <span role="cell">{due ? <span className={'due ' + due.tone}>{due.text}</span> : <small className="muted">—</small>}</span>
            <span role="cell">
              <span className={'tag p-' + t.priority}>{PRIORITY_LABEL[t.priority]}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}
