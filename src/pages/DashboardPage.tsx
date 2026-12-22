import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, errText } from '../supabase';
import { useStore } from '../store';
import { go } from '../router';
import type { Priority, TaskStatus } from '../types';
import { Avatar, Empty, Icon, Spinner } from '../ui';
import { ProjectTag, projectOf, useProjects } from '../components/TaskProjects';
import { canSeeDashboard, displayName, dueInfo, PRIORITY_LABEL, STATUS_LABEL } from '../util';

type Totals = {
  open: number;
  todo: number;
  doing: number;
  review: number;
  late: number;
  due_week: number;
  unassigned: number;
  created: number;
  done: number;
  done_late: number;
  avg_days: number | null;
};
type PersonTask = { id: string; title: string; status: TaskStatus; priority: Priority; project_id: string | null; due_at: string | null; late: boolean; can_open: boolean };
type DoneTask = { id: string; title: string; project_id: string | null; completed_at: string; can_open: boolean };
type PersonRow = {
  id: string;
  open: number;
  doing: number;
  review: number;
  late: number;
  due_week: number;
  done: number;
  tasks?: PersonTask[];
  done_tasks?: DoneTask[];
};
type ProjRow = { project_id: string | null; open: number; late: number; done: number };
type Week = { week: string; created: number; done: number };
type LateTask = { id: string; title: string; assignee_id: string | null; due_at: string; priority: Priority; project_id: string | null; status: TaskStatus; can_open: boolean };
type Dash = {
  dept: string | null;
  is_admin: boolean;
  departments: string[];
  totals: Totals;
  people: PersonRow[];
  projects: ProjRow[];
  weekly: Week[];
  late_tasks: LateTask[];
};

const PERIODS: [number, string][] = [
  [7, '7일'],
  [30, '30일'],
  [90, '90일'],
];
const daysLate = (iso: string) => Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 864e5));
/** 높은 직책이 위로: 처장 → 부처장 → 센터장 → 팀장 → 나머지 */
const TITLE_RANK: Record<string, number> = { 처장: 0, 부처장: 1, 센터장: 2, 팀장: 3 };
const rankOf = (t: string | null | undefined) => TITLE_RANK[t ?? ''] ?? 9;

/** 팀장 이상(자기 부서)·관리자(전체·부서별)가 보는 업무 현황 */
export default function DashboardPage() {
  const { me } = useStore();
  const [days, setDays] = useState(() => Number(localStorage.getItem('dash.days')) || 30);
  const [dept, setDept] = useState(() => localStorage.getItem('dash.dept') ?? '');
  const [data, setData] = useState<Dash | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('task_dashboard', { p_days: days, p_dept: dept || null });
    if (error) return setErr(errText(error));
    setErr(null);
    setData(data as Dash);
  }, [days, dept]);

  useEffect(() => {
    localStorage.setItem('dash.days', String(days));
    localStorage.setItem('dash.dept', dept);
    load();
    // 업무가 바뀌면 다시 집계 (몰려서 바뀔 때는 한 번만)
    let t: number | undefined;
    const ch = supabase
      .channel('dash-' + me.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, () => {
        clearTimeout(t);
        t = window.setTimeout(load, 600);
      })
      .subscribe();
    return () => {
      clearTimeout(t);
      supabase.removeChannel(ch);
    };
  }, [load, days, dept, me.id]);

  if (!canSeeDashboard(me))
    return (
      <div className="page narrow">
        <Empty icon="lock" title="팀장 이상 직책이나 관리자만 볼 수 있어요">
          직책은 관리자가 사용자 관리에서 정해요.
        </Empty>
      </div>
    );

  return (
    <div className="page dash">
      <header className="page-head">
        <div className="row min0">
          <button type="button" className="icon-btn" onClick={() => go('tasks')} aria-label="업무로 돌아가기" title="업무로 돌아가기">
            <Icon name="back" />
          </button>
          <h1 className="ellipsis">업무 현황</h1>
        </div>
      </header>

      <div className="dash-filters">
        {me.role === 'admin' ? (
          <label className="period-pick">
            <Icon name="people" size={16} />
            <span>범위</span>
            <select value={dept} onChange={(e) => setDept(e.target.value)} aria-label="부서">
              <option value="">전체</option>
              {(data?.departments ?? (dept ? [dept] : [])).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="period-pick">
            <Icon name="people" size={16} /> {data?.dept ?? me.department ?? '내 부서'}
          </span>
        )}
        <div className="seg sm" role="radiogroup" aria-label="기간">
          {PERIODS.map(([d, label]) => (
            <button key={d} type="button" role="radio" aria-checked={days === d} className={days === d ? 'on' : ''} onClick={() => setDays(d)}>
              최근 {label}
            </button>
          ))}
        </div>
      </div>

      {err && <p className="error">{err}</p>}
      {!data && !err && <Spinner />}
      {data && <DashBody d={data} days={days} />}
    </div>
  );
}

function DashBody({ d, days }: { d: Dash; days: number }) {
  const { person } = useStore();
  const projects = useProjects();
  const t = d.totals;
  const onTime = t.done ? Math.round(((t.done - t.done_late) / t.done) * 100) : null;

  // 팀장 이상 직책이 맨 위, 그 아래는 이름 순
  const people = useMemo(
    () =>
      [...d.people].sort(
        (a, b) =>
          rankOf(person(a.id)?.title) - rankOf(person(b.id)?.title) ||
          displayName(person(a.id)).localeCompare(displayName(person(b.id)), 'ko'),
      ),
    [d.people, person],
  );
  const maxOpen = Math.max(1, ...people.map((p) => p.open));
  const [tab, setTab] = useState<AttnTab | null>(null);
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const see = (k: AttnTab) => {
    setTab(k);
    jump('dash-attn');
  };
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const hasWork = people.filter((r) => r.open || r.done);
  const allOpen = hasWork.length > 0 && hasWork.every((r) => open.has(r.id));
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <>
      <div className="kpis">
        <Kpi
          label="진행 중"
          value={t.open}
          sub={`할 일 ${t.todo} · 진행 ${t.doing} · 검토 ${t.review}`}
          onClick={() => jump('dash-people')}
          bar={t.open ? [t.doing, t.review, t.todo] : undefined}
        />
        <Kpi label="마감 지남" value={t.late} tone={t.late ? 'late' : undefined} sub={t.late ? '바로 확인이 필요해요' : '없어요'} onClick={() => see('late')} />
        <Kpi label="이번 주 마감" value={t.due_week} tone={t.due_week ? 'soon' : undefined} sub={t.due_week ? '일요일까지' : '없어요'} onClick={() => see('week')} />
        <Kpi
          label={`최근 ${days}일 완료`}
          value={t.done}
          sub={t.done ? `기한 내 ${onTime}%${t.avg_days !== null ? ` · 평균 ${t.avg_days}일` : ''}` : `새로 생긴 업무 ${t.created}건`}
          onClick={() => jump('dash-trend')}
        />
      </div>

      <Attention d={d} people={people} tab={tab} setTab={setTab} />

      <section className="dash-card" id="dash-people">
        <header className="dash-card-head">
          <h2>담당자별 업무량</h2>
          <span className="row dash-head-tools">
            <Legend />
            {hasWork.length > 0 && (
              <button type="button" className="link small" onClick={() => setOpen(allOpen ? new Set() : new Set(hasWork.map((r) => r.id)))}>
                {allOpen ? '모두 접기' : '모두 펼치기'}
              </button>
            )}
          </span>
        </header>
        {people.length === 0 ? (
          <p className="muted">이 범위에 사람이 없어요.</p>
        ) : (
          <div className="load-table" role="table" aria-label="담당자별 업무량">
            <div className="lt-row lt-head" role="row">
              <span role="columnheader">담당자</span>
              <span role="columnheader">진행 중 업무</span>
              <span role="columnheader">마감 지남</span>
              <span role="columnheader">이번 주</span>
              <span role="columnheader">완료</span>
            </div>
            {people.map((r) => {
              const p = person(r.id);
              const todo = r.open - r.doing - r.review;
              const busy = r.open > 0 || r.done > 0;
              const isOpen = open.has(r.id);
              return (
                <div key={r.id} className={'lt-item' + (isOpen ? ' open' : '')} role="rowgroup">
                  <div className="lt-row" role="row">
                    <span role="cell" className="lt-person min0">
                      <button
                        type="button"
                        className="lt-toggle min0"
                        onClick={() => busy && toggle(r.id)}
                        aria-expanded={busy ? isOpen : undefined}
                        disabled={!busy}
                        title={busy ? (isOpen ? '업무 접기' : '어떤 업무인지 보기') : '맡은 업무 없음'}
                      >
                        <Icon name="chevron" size={14} className="lt-chev" />
                        <Avatar p={p} size={26} />
                        <span className="min0">
                          <strong className="ellipsis">{displayName(p)}</strong>
                          {p?.title && <small className="muted">{p.title}</small>}
                        </span>
                      </button>
                    </span>
                    <span role="cell" className="lt-bar">
                      <StackBar doing={r.doing} review={r.review} todo={todo} max={maxOpen} who={displayName(p)} />
                      <b>{r.open}</b>
                    </span>
                    <span role="cell" className={r.late ? 'late-num' : 'muted'}>
                      {r.late ? (
                        <>
                          <Icon name="clock" size={13} /> {r.late}
                        </>
                      ) : (
                        0
                      )}
                    </span>
                    <span role="cell">{r.due_week}</span>
                    <span role="cell">{r.done}</span>
                  </div>
                  {busy && <WorkSummary r={r} days={days} expanded={isOpen} onToggle={() => toggle(r.id)} />}
                </div>
              );
            })}
            {t.unassigned > 0 && (
              <div className="lt-row lt-note" role="row">
                <span role="cell" className="muted">
                  담당자 없는 업무 {t.unassigned}건
                </span>
              </div>
            )}
          </div>
        )}
      </section>

      <div className="dash-grid" id="dash-trend">
        <section className="dash-card">
          <header className="dash-card-head">
            <h2>주간 추이</h2>
            <span className="legend">
              <i className="sw s1" /> 새로 생김 <i className="sw s2" /> 완료
            </span>
          </header>
          <WeeklyBars weeks={d.weekly} />
        </section>

        <section className="dash-card">
          <header className="dash-card-head">
            <h2>분류별</h2>
          </header>
          {d.projects.length === 0 ? (
            <p className="muted">진행 중이거나 최근 완료한 업무가 없어요.</p>
          ) : (
            <ul className="proj-stats">
              {[...d.projects]
                .sort((a, b) => b.open - a.open || b.done - a.done)
                .map((r) => {
                  const pr = projectOf(projects, r.project_id);
                  return (
                    <li key={r.project_id ?? 'none'}>
                      <span className="min0">{pr ? <ProjectTag p={pr} /> : <span className="muted small">분류 없음</span>}</span>
                      <span className="num">
                        진행 <b>{r.open}</b>
                      </span>
                      <span className={'num' + (r.late ? ' late-num' : ' muted')}>
                        지남 <b>{r.late}</b>
                      </span>
                      <span className="num muted">
                        완료 <b>{r.done}</b>
                      </span>
                    </li>
                  );
                })}
            </ul>
          )}
        </section>
      </div>

    </>
  );
}

/** 한 사람이 무슨 일을 하는지: 접혀 있을 땐 분류별 건수와 대표 업무 한 줄, 펼치면 업무 목록 */
function WorkSummary({ r, days, expanded, onToggle }: { r: PersonRow; days: number; expanded: boolean; onToggle: () => void }) {
  const projects = useProjects();
  const tasks = r.tasks ?? [];
  const done = r.done_tasks ?? [];

  // 진행 중 업무를 분류별로 묶어 많은 순
  const groups = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of tasks) m.set(x.project_id ?? '', (m.get(x.project_id ?? '') ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [tasks]);

  if (!expanded) {
    const first = tasks[0];
    return (
      <button type="button" className="lt-sum" onClick={onToggle} aria-label="업무 펼치기">
        {groups.length > 0 ? (
          <span className="lt-groups">
            {groups.slice(0, 4).map(([pid, n]) => {
              const pr = projectOf(projects, pid || null);
              return (
                <span key={pid || 'none'} className="lt-group">
                  {pr ? <ProjectTag p={pr} small /> : <span className="muted">분류 없음</span>}
                  <b>{n}</b>
                </span>
              );
            })}
            {groups.length > 4 && <span className="muted">외 {groups.length - 4}개 분류</span>}
          </span>
        ) : (
          <span className="muted">진행 중인 업무 없음</span>
        )}
        <span className="lt-first min0">
          {first ? (
            <>
              <span className="ellipsis">{first.title}</span>
              {r.open > 1 && <span className="muted lt-rest">외 {r.open - 1}건</span>}
            </>
          ) : (
            done.length > 0 && <span className="muted ellipsis">최근 완료 · {done[0].title}</span>
          )}
        </span>
      </button>
    );
  }

  return (
    <div className="lt-detail">
      {tasks.length > 0 && (
        <ul className="lt-tasks" aria-label="진행 중 업무">
          {tasks.map((x) => {
            const pr = projectOf(projects, x.project_id);
            const due = dueInfo(x.due_at, false);
            const body = (
              <>
                <span className={'lt-st st-' + x.status}>{STATUS_LABEL[x.status]}</span>
                <span className="grow min0 late-title">
                  {pr && <ProjectTag p={pr} small />}
                  <span className="ellipsis">{x.title}</span>
                </span>
                {(x.priority === 'high' || x.priority === 'urgent') && <span className={'tag p-' + x.priority}>{PRIORITY_LABEL[x.priority]}</span>}
                <small className={'lt-due' + (x.late ? ' late-num' : due?.tone === 'soon' ? ' soon' : ' muted')}>
                  {x.late && x.due_at ? `${daysLate(x.due_at)}일 지남` : due ? due.text : '기한 없음'}
                </small>
              </>
            );
            return (
              <li key={x.id}>
                {x.can_open ? (
                  <a href={'#/task/' + x.id} className="lt-task">
                    {body}
                  </a>
                ) : (
                  <div className="lt-task locked" title="요청자·담당자·참조자만 열어 볼 수 있어요">
                    {body}
                  </div>
                )}
              </li>
            );
          })}
          {r.open > tasks.length && <li className="muted small lt-more">외 {r.open - tasks.length}건 더 있어요</li>}
        </ul>
      )}
      {done.length > 0 && (
        <div className="lt-done">
          <small className="muted">최근 {days}일 완료</small>
          <ul>
            {done.map((x) => {
              const pr = projectOf(projects, x.project_id);
              return (
                <li key={x.id}>
                  <Icon name="check" size={13} />
                  {pr && <ProjectTag p={pr} small />}
                  {x.can_open ? (
                    <a href={'#/task/' + x.id} className="ellipsis">
                      {x.title}
                    </a>
                  ) : (
                    <span className="ellipsis">{x.title}</span>
                  )}
                </li>
              );
            })}
            {r.done > done.length && <li className="muted small">외 {r.done - done.length}건</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  tone,
  onClick,
  bar,
}: {
  label: string;
  value: number | string;
  sub?: string;
  tone?: 'late' | 'soon';
  onClick?: () => void;
  bar?: [number, number, number];
}) {
  return (
    <button type="button" className={'kpi' + (tone ? ' ' + tone : '')} onClick={onClick}>
      <span className="kpi-label">{label}</span>
      <b>{value}</b>
      {bar && (
        <span className="kpi-bar" aria-hidden="true">
          {bar[0] > 0 && <i className="seg-fill s1" style={{ flexGrow: bar[0] }} />}
          {bar[1] > 0 && <i className="seg-fill s2" style={{ flexGrow: bar[1] }} />}
          {bar[2] > 0 && <i className="seg-fill s3" style={{ flexGrow: bar[2] }} />}
        </span>
      )}
      {sub && <small>{sub}</small>}
    </button>
  );
}

type AttnTab = 'late' | 'week' | 'review';
type AttnItem = {
  id: string;
  title: string;
  assignee_id: string | null;
  due_at: string | null;
  priority: Priority;
  project_id: string | null;
  status: TaskStatus;
  can_open: boolean;
};

/** 다음 주 월요일 0시 (이번 주 마감 기준) */
function weekEnd() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
  return d.getTime();
}

function dueBadge(k: AttnTab, x: AttnItem) {
  if (k === 'late' && x.due_at) return <span className="attn-badge late">{daysLate(x.due_at)}일 지남</span>;
  if (k === 'review') return <span className="attn-badge review">검토 요청</span>;
  if (!x.due_at) return <span className="attn-badge">기한 없음</span>;
  const d = new Date(x.due_at);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const n = Math.floor((new Date(d).setHours(0, 0, 0, 0) - today.getTime()) / 864e5);
  return <span className="attn-badge soon">{n <= 0 ? '오늘' : n === 1 ? '내일' : `${'일월화수목금토'[d.getDay()]}요일`}</span>;
}

/** 지금 손봐야 할 업무: 마감 지남 / 이번 주 마감 / 검토 대기 */
function Attention({ d, people, tab, setTab }: { d: Dash; people: PersonRow[]; tab: AttnTab | null; setTab: (k: AttnTab) => void }) {
  const { person } = useStore();
  const projects = useProjects();
  const lists = useMemo(() => {
    const end = weekEnd();
    const now = Date.now();
    const all: AttnItem[] = people.flatMap((r) => (r.tasks ?? []).map((x) => ({ ...x, assignee_id: r.id })));
    const byDue = (a: AttnItem, b: AttnItem) => (a.due_at ? Date.parse(a.due_at) : Infinity) - (b.due_at ? Date.parse(b.due_at) : Infinity);
    return {
      late: d.late_tasks as AttnItem[],
      week: all.filter((x) => x.due_at && Date.parse(x.due_at) >= now && Date.parse(x.due_at) < end).sort(byDue),
      review: all.filter((x) => x.status === 'review').sort(byDue),
    };
  }, [d.late_tasks, people]);
  const counts = { late: d.totals.late, week: d.totals.due_week, review: d.totals.review };
  const cur: AttnTab = tab ?? (counts.late ? 'late' : counts.week ? 'week' : 'review');
  const items = lists[cur];
  const TABS: [AttnTab, string][] = [
    ['late', '마감 지남'],
    ['week', '이번 주 마감'],
    ['review', '검토 대기'],
  ];
  const empty = { late: '마감이 지난 업무가 없어요.', week: '이번 주에 마감되는 업무가 없어요.', review: '검토를 기다리는 업무가 없어요.' };

  return (
    <section className="dash-card attn" id="dash-attn">
      <header className="dash-card-head">
        <h2>확인이 필요한 업무</h2>
        <div className="seg sm attn-tabs" role="tablist" aria-label="확인이 필요한 업무">
          {TABS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={cur === k} className={(cur === k ? 'on ' : '') + 'at-' + k} onClick={() => setTab(k)}>
              {label} <small>{counts[k]}</small>
            </button>
          ))}
        </div>
      </header>
      {items.length === 0 ? (
        <p className="attn-empty">
          <Icon name="check" size={16} /> {empty[cur]}
        </p>
      ) : (
        <ul className="late-list">
          {items.slice(0, 12).map((x) => {
            const pr = projectOf(projects, x.project_id);
            const a = person(x.assignee_id);
            const body = (
              <>
                {dueBadge(cur, x)}
                <span className="grow min0 late-title">
                  {pr && <ProjectTag p={pr} small />}
                  <span className="ellipsis">{x.title}</span>
                </span>
                <span className="late-meta">
                  {cur !== 'review' && <small className="muted">{STATUS_LABEL[x.status]}</small>}
                  {(x.priority === 'high' || x.priority === 'urgent') && <span className={'tag p-' + x.priority}>{PRIORITY_LABEL[x.priority]}</span>}
                  <span className="tt-person">
                    <Avatar p={a} size={20} />
                    <small>{a ? displayName(a) : '담당자 없음'}</small>
                  </span>
                </span>
              </>
            );
            return (
              <li key={x.id}>
                {x.can_open ? (
                  <a href={'#/task/' + x.id} className="late-row">
                    {body}
                  </a>
                ) : (
                  <div className="late-row locked" title="요청자·담당자·참조자만 열어 볼 수 있어요">
                    {body}
                    <Icon name="lock" size={13} className="muted" />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {counts[cur] > Math.min(items.length, 12) && <p className="muted small">외 {counts[cur] - Math.min(items.length, 12)}건은 담당자별 목록에서 볼 수 있어요.</p>}
    </section>
  );
}

function Legend() {
  return (
    <span className="legend">
      <i className="sw s1" /> 진행 중 <i className="sw s2" /> 검토 요청 <i className="sw s3" /> 할 일
    </span>
  );
}

/** 한 사람의 진행 중 업무를 단계별로 쌓은 가로 막대. 길이는 가장 많은 사람 기준 */
function StackBar({ doing, review, todo, max, who }: { doing: number; review: number; todo: number; max: number; who: string }) {
  const seg = (n: number, cls: string, label: string) =>
    n > 0 && <i className={'seg-fill ' + cls} style={{ flexGrow: n }} title={`${who} · ${label} ${n}건`} aria-label={`${label} ${n}건`} />;
  const total = doing + review + todo;
  if (!total) return <span className="stack-bar stack-none" aria-label="진행 중 업무 없음" />;
  return (
    <span className="stack-bar" style={{ width: `${Math.max(8, (total / max) * 100)}%` }}>
      {seg(doing, 's1', '진행 중')}
      {seg(review, 's2', '검토 요청')}
      {seg(todo, 's3', '할 일')}
    </span>
  );
}

/** 최근 8주: 새로 생긴 업무와 완료한 업무를 주마다 나란히 */
function WeeklyBars({ weeks }: { weeks: Week[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...weeks.map((w) => Math.max(w.created, w.done)));
  const label = (w: string) => {
    const [, m, d] = w.split('-').map(Number);
    return `${m}/${d}`;
  };
  if (table)
    return (
      <>
        <table className="mini-table">
          <thead>
            <tr>
              <th>주 시작</th>
              <th>새로 생김</th>
              <th>완료</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.week}>
                <td>{label(w.week)}</td>
                <td>{w.created}</td>
                <td>{w.done}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="link small" onClick={() => setTable(false)}>
          막대로 보기
        </button>
      </>
    );
  return (
    <>
      <div className="week-bars" onMouseLeave={() => setHover(null)}>
        {weeks.map((w, i) => (
          <button
            key={w.week}
            type="button"
            className={'wb' + (hover === i ? ' on' : '')}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onClick={() => setHover(hover === i ? null : i)}
            aria-label={`${label(w.week)} 주: 새로 생김 ${w.created}건, 완료 ${w.done}건`}
          >
            <span className="wb-plot">
              <i className="s1" style={{ height: `${(w.created / max) * 100}%` }} />
              <i className="s2" style={{ height: `${(w.done / max) * 100}%` }} />
            </span>
            <small>{label(w.week)}</small>
            {hover === i && (
              <span className="wb-tip" role="status">
                <b>{label(w.week)} 주</b>
                <span>
                  <i className="sw s1" /> 새로 생김 {w.created}
                </span>
                <span>
                  <i className="sw s2" /> 완료 {w.done}
                </span>
              </span>
            )}
          </button>
        ))}
      </div>
      <button type="button" className="link small" onClick={() => setTable(true)}>
        표로 보기
      </button>
    </>
  );
}
