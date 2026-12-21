import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { go } from '../router';
import { Icon, Spinner } from '../ui';
import { Kanban, TaskDetail, TaskForm, useTasks } from '../components/Tasks';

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

/** 내가 볼 수 있는 업무 전부를 할 일 → 진행 중 → 검토 요청 → 완료 단계별로 */
export default function TasksPage({ openId }: { openId?: string }) {
  const { me } = useStore();
  const [creating, setCreating] = useState(false);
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

  const sum = useMemo(() => {
    const open = (tasks ?? []).filter((t) => t.status !== 'done');
    const now = Date.now();
    const due = (t: (typeof open)[number]) => (t.due_at ? new Date(t.due_at).getTime() : null);
    return {
      open: open.length,
      late: open.filter((t) => (due(t) ?? Infinity) < now).length,
      soon: open.filter((t) => {
        const d = due(t);
        return d !== null && d >= now && d - now < 864e5;
      }).length,
      review: open.filter((t) => t.created_by === me.id && t.status === 'review').length,
    };
  }, [tasks, me.id]);

  return (
    <div className="page">
      <header className="page-head">
        <h1>업무</h1>
        <button type="button" className="primary" onClick={() => setCreating(true)}>
          <Icon name="plus" size={18} /> 새 업무
        </button>
      </header>

      <div className="stats">
        <div className="stat">
          <b>{sum.open}</b>
          <span>진행할 업무</span>
        </div>
        <div className={'stat' + (sum.late ? ' late' : '')}>
          <b>{sum.late}</b>
          <span>마감 지남</span>
        </div>
        <div className={'stat' + (sum.soon ? ' soon' : '')}>
          <b>{sum.soon}</b>
          <span>24시간 안 마감</span>
        </div>
        <div className={'stat' + (sum.review ? ' review' : '')}>
          <b>{sum.review}</b>
          <span>내 검토 대기</span>
        </div>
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
        <small className="muted">등록·진행·완료 등 마지막으로 바뀐 날 기준</small>
      </div>

      {!tasks ? <Spinner /> : <Kanban tasks={tasks} onOpen={(id) => go('task/' + id)} showRoom />}

      {creating && <TaskForm chooseRoom onClose={() => setCreating(false)} />}
      {openId && <TaskDetail id={openId} onClose={() => go('tasks')} />}
    </div>
  );
}
