import { useEffect, useState, useSyncExternalStore } from 'react';
import { supabase, errText } from '../supabase';
import { useStore } from '../store';
import type { ProjectColor, Task, TaskProject } from '../types';
import { Empty, Icon, Modal } from '../ui';
import { displayName } from '../util';

export const PROJECT_COLORS: { id: ProjectColor; label: string }[] = [
  { id: 'blue', label: '파랑' },
  { id: 'green', label: '초록' },
  { id: 'orange', label: '주황' },
  { id: 'red', label: '빨강' },
  { id: 'purple', label: '보라' },
  { id: 'teal', label: '청록' },
  { id: 'gray', label: '회색' },
];

// ── 분류 목록: 앱 전체에서 한 번만 읽고, 실시간으로 함께 쓴다 ──
let cache: TaskProject[] | null = null;
const subs = new Set<() => void>();
let channel: ReturnType<typeof supabase.channel> | null = null;

async function loadProjects() {
  const { data } = await supabase.from('task_projects').select('*').order('name');
  cache = (data as TaskProject[]) ?? [];
  subs.forEach((f) => f());
}

function subscribe(f: () => void) {
  subs.add(f);
  if (!channel) {
    loadProjects();
    channel = supabase
      .channel('task-projects')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_projects' }, loadProjects)
      .subscribe();
  }
  return () => {
    subs.delete(f);
    if (!subs.size && channel) {
      supabase.removeChannel(channel);
      channel = null;
    }
  };
}

/** 모든 분류(보관한 것 포함). 아직 못 읽었으면 null */
export function useProjects() {
  return useSyncExternalStore(subscribe, () => cache);
}

export function projectOf(list: TaskProject[] | null, id: string | null | undefined) {
  return id ? list?.find((p) => p.id === id) : undefined;
}

export function ProjectTag({ p, small }: { p: TaskProject | undefined; small?: boolean }) {
  if (!p) return null;
  return (
    <span className={'proj-tag pc-' + p.color + (small ? ' sm' : '')} title={p.description || p.name}>
      <i aria-hidden="true" />
      <span className="ellipsis">{p.name}</span>
    </span>
  );
}

/** 업무 분류 고르기 (보관한 분류는 지금 고른 값일 때만 보인다) */
export function ProjectSelect({ value, onChange, disabled }: { value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const projects = useProjects() ?? [];
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
      <option value="">분류 없음</option>
      {projects
        .filter((p) => !p.archived || p.id === value)
        .map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {p.archived ? ' (보관됨)' : ''}
          </option>
        ))}
    </select>
  );
}

// ── 분류 관리 ──────────────────────────────────────
export function ProjectManager({ tasks, onClose }: { tasks: Task[]; onClose: () => void }) {
  const { me, person, toast } = useStore();
  const projects = useProjects();
  const [editing, setEditing] = useState<TaskProject | 'new' | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const openCount = (id: string) => tasks.filter((t) => t.project_id === id && t.status !== 'done').length;
  const list = (projects ?? []).filter((p) => showArchived || !p.archived);
  const archivedN = (projects ?? []).filter((p) => p.archived).length;
  const canManage = (p: TaskProject) => p.created_by === me.id || me.role === 'admin';

  const update = async (p: TaskProject, patch: Partial<TaskProject>, done: string) => {
    const { error } = await supabase.from('task_projects').update(patch).eq('id', p.id);
    if (error) return toast(errText(error));
    toast(done);
    loadProjects();
  };

  return (
    <Modal
      title="업무 분류 관리"
      onClose={onClose}
      footer={
        <>
          {archivedN > 0 && (
            <label className="check-line grow">
              <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
              보관한 분류 보기 ({archivedN})
            </label>
          )}
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            <Icon name="plus" size={16} /> 새 분류
          </button>
        </>
      }
    >
      <p className="muted small">프로젝트나 업무 종류별로 묶어 보세요. 분류는 모든 사람이 함께 써요. 고치기·지우기는 만든 사람과 관리자만 할 수 있어요.</p>
      {projects && list.length === 0 && (
        <Empty icon="flag" title="아직 분류가 없어요">
          예: 2학기 학사일정, 입시 홍보, 예산 집행
        </Empty>
      )}
      <ul className="proj-list">
        {list.map((p) => (
          <li key={p.id} className={p.archived ? 'archived' : ''}>
            <span className={'proj-dot pc-' + p.color} aria-hidden="true" />
            <span className="grow min0">
              <strong className="ellipsis">
                {p.name} {p.archived && <span className="tag">보관됨</span>}
              </strong>
              <small className="muted ellipsis">
                진행 중 {openCount(p.id)}건 · {displayName(person(p.created_by))}
                {p.description ? ' · ' + p.description : ''}
              </small>
            </span>
            {canManage(p) && (
              <span className="row">
                <button type="button" className="icon-btn sm" aria-label={p.name + ' 고치기'} title="고치기" onClick={() => setEditing(p)}>
                  <Icon name="edit" size={16} />
                </button>
                <button
                  type="button"
                  className="ghost sm"
                  onClick={() => update(p, { archived: !p.archived }, p.archived ? '분류를 다시 꺼냈어요.' : '분류를 보관했어요. 업무는 그대로 남아요.')}
                >
                  {p.archived ? '꺼내기' : '보관'}
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {editing && <ProjectForm p={editing === 'new' ? null : editing} taskCount={editing === 'new' ? 0 : tasks.filter((t) => t.project_id === editing.id).length} onClose={() => setEditing(null)} />}
    </Modal>
  );
}

function ProjectForm({ p, taskCount, onClose }: { p: TaskProject | null; taskCount: number; onClose: () => void }) {
  const { me, toast } = useStore();
  const [name, setName] = useState(p?.name ?? '');
  const [desc, setDesc] = useState(p?.description ?? '');
  const [color, setColor] = useState<ProjectColor>(p?.color ?? 'blue');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setErr(null), [name]);

  const save = async () => {
    setBusy(true);
    const row = { name: name.trim(), description: desc.trim(), color };
    const { error } = p ? await supabase.from('task_projects').update(row).eq('id', p.id) : await supabase.from('task_projects').insert({ ...row, created_by: me.id });
    setBusy(false);
    if (error) return setErr(errText(error));
    toast(p ? '분류를 고쳤어요.' : '분류를 만들었어요.');
    loadProjects();
    onClose();
  };

  const remove = async () => {
    if (!p) return;
    const msg = taskCount ? `'${p.name}' 분류를 지울까요? 이 분류의 업무 ${taskCount}건은 지워지지 않고 '분류 없음'이 돼요.` : `'${p.name}' 분류를 지울까요?`;
    if (!window.confirm(msg)) return;
    const { error } = await supabase.from('task_projects').delete().eq('id', p.id);
    if (error) return setErr(errText(error));
    toast('분류를 지웠어요.');
    loadProjects();
    onClose();
  };

  return (
    <Modal
      title={p ? '분류 고치기' : '새 분류'}
      onClose={onClose}
      footer={
        <>
          {err && <p className="error grow">{err}</p>}
          {p && !err && (
            <button type="button" className="danger-btn sm grow-start" onClick={remove}>
              <Icon name="trash" size={16} /> 삭제
            </button>
          )}
          <button type="button" className="ghost" onClick={onClose}>
            취소
          </button>
          <button type="button" className="primary" disabled={busy || !name.trim()} onClick={save}>
            {p ? '저장' : '만들기'}
          </button>
        </>
      }
    >
      <label className="field">
        <span>이름</span>
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="예: 2학기 학사일정" autoFocus />
      </label>
      <label className="field">
        <span>설명 (선택)</span>
        <input value={desc} maxLength={500} onChange={(e) => setDesc(e.target.value)} placeholder="어떤 업무를 묶는지" />
      </label>
      <div className="field">
        <span>색</span>
        <div className="color-pick" role="radiogroup" aria-label="색">
          {PROJECT_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={color === c.id}
              aria-label={c.label}
              title={c.label}
              className={'proj-dot big pc-' + c.id + (color === c.id ? ' on' : '')}
              onClick={() => setColor(c.id)}
            />
          ))}
        </div>
      </div>
    </Modal>
  );
}
