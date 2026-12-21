import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { go } from '../router';
import { Icon, Spinner } from '../ui';
import { Kanban, TaskDetail, TaskForm, useTasks } from '../components/Tasks';

/** 내가 볼 수 있는 업무 전부를 할 일 → 진행 중 → 검토 요청 → 완료 단계별로 */
export default function TasksPage({ openId }: { openId?: string }) {
  const { me } = useStore();
  const [creating, setCreating] = useState(false);
  const { tasks } = useTasks({});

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

      {!tasks ? <Spinner /> : <Kanban tasks={tasks} onOpen={(id) => go('task/' + id)} showRoom />}

      {creating && <TaskForm chooseRoom onClose={() => setCreating(false)} />}
      {openId && <TaskDetail id={openId} onClose={() => go('tasks')} />}
    </div>
  );
}
