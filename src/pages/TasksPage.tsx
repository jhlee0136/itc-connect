import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { go } from '../router';
import type { Task } from '../types';
import { Empty, Icon, Spinner } from '../ui';
import { Kanban, TaskCard, TaskDetail, TaskForm, useTasks } from '../components/Tasks';
import { STATUS_LABEL } from '../util';

type View = 'mine' | 'requested' | 'all';

export default function TasksPage({ openId }: { openId?: string }) {
  const { me } = useStore();
  const [view, setView] = useState<View>('mine');
  const [mode, setMode] = useState<'list' | 'board'>(() => (window.innerWidth > 900 ? 'board' : 'list'));
  const [creating, setCreating] = useState(false);
  const filter = view === 'mine' ? { assignee: me.id } : view === 'requested' ? { creator: me.id } : {};
  const { tasks } = useTasks(filter);
  const { tasks: all } = useTasks({});

  // 요약은 보이는 모든 업무 기준
  const sum = useMemo(() => {
    const open = (all ?? []).filter((t) => t.status !== 'done');
    const now = Date.now();
    return {
      late: open.filter((t) => t.assignee_id === me.id && t.due_at && new Date(t.due_at).getTime() < now).length,
      today: open.filter((t) => t.assignee_id === me.id && t.due_at && new Date(t.due_at).getTime() - now < 864e5 && new Date(t.due_at).getTime() >= now).length,
      review: open.filter((t) => t.created_by === me.id && t.status === 'review').length,
      mine: open.filter((t) => t.assignee_id === me.id).length,
    };
  }, [all, me.id]);

  return (
    <div className="page">
      <header className="page-head">
        <h1>업무</h1>
        <button type="button" className="primary" onClick={() => setCreating(true)}>
          <Icon name="plus" size={18} /> 새 업무
        </button>
      </header>

      <div className="stats">
        <button type="button" className="stat" onClick={() => setView('mine')}>
          <b>{sum.mine}</b>
          <span>내가 할 일</span>
        </button>
        <button type="button" className={'stat' + (sum.late ? ' late' : '')} onClick={() => setView('mine')}>
          <b>{sum.late}</b>
          <span>마감 지남</span>
        </button>
        <button type="button" className={'stat' + (sum.today ? ' soon' : '')} onClick={() => setView('mine')}>
          <b>{sum.today}</b>
          <span>24시간 안 마감</span>
        </button>
        <button type="button" className={'stat' + (sum.review ? ' review' : '')} onClick={() => setView('requested')}>
          <b>{sum.review}</b>
          <span>내 검토 대기</span>
        </button>
      </div>

      <div className="toolbar">
        <div className="seg" role="tablist">
          {(
            [
              ['mine', '내가 맡은'],
              ['requested', '내가 요청한'],
              ['all', '전체'],
            ] as [View, string][]
          ).map(([v, label]) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
              {label}
            </button>
          ))}
        </div>
        <div className="seg">
          <button type="button" className={mode === 'list' ? 'on' : ''} onClick={() => setMode('list')} aria-label="목록으로 보기">
            <Icon name="list" size={16} />
          </button>
          <button type="button" className={mode === 'board' ? 'on' : ''} onClick={() => setMode('board')} aria-label="보드로 보기">
            <Icon name="board" size={16} />
          </button>
        </div>
      </div>

      {!tasks ? (
        <Spinner />
      ) : mode === 'board' ? (
        <Kanban tasks={tasks} onOpen={(id) => go('task/' + id)} showRoom />
      ) : (
        <TaskList tasks={tasks} />
      )}

      {creating && <TaskForm chooseRoom onClose={() => setCreating(false)} />}
      {openId && <TaskDetail id={openId} onClose={() => go('tasks')} />}
    </div>
  );
}

function TaskList({ tasks }: { tasks: Task[] }) {
  const [showDone, setShowDone] = useState(false);
  const open = tasks.filter((t) => t.status !== 'done');
  const done = tasks.filter((t) => t.status === 'done');
  if (!tasks.length)
    return (
      <Empty icon="task" title="업무가 없어요">
        대화 메시지의 업무 아이콘이나 '새 업무'로 만들 수 있어요.
      </Empty>
    );
  const groups = (['review', 'doing', 'todo'] as const).map((s) => [s, open.filter((t) => t.status === s)] as const);
  return (
    <div className="task-list">
      {groups.map(
        ([s, list]) =>
          list.length > 0 && (
            <section key={s}>
              <h3 className={'group-h s-' + s}>
                {STATUS_LABEL[s]} <span className="muted">{list.length}</span>
              </h3>
              <ul className="card-grid">
                {list.map((t) => (
                  <li key={t.id}>
                    <TaskCard t={t} onOpen={() => go('task/' + t.id)} showRoom />
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
      {done.length > 0 && (
        <section>
          <button type="button" className="group-h link" onClick={() => setShowDone(!showDone)}>
            완료 {done.length} {showDone ? '접기' : '보기'}
          </button>
          {showDone && (
            <ul className="card-grid">
              {done.slice(0, 50).map((t) => (
                <li key={t.id}>
                  <TaskCard t={t} onOpen={() => go('task/' + t.id)} showRoom />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
