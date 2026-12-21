import { useCallback, useEffect, useState } from 'react';
import { supabase, errText } from '../supabase';
import { useApprovedPeople, useStore } from '../store';
import type { Profile, Task } from '../types';
import { Avatar } from '../ui';
import { displayName } from '../util';

/** 참조자 고르기: 고른 사람은 칩으로, 아래 목록에서 더 고른다 */
export function WatcherPicker({
  selected,
  onAdd,
  onRemove,
  exclude = [],
  canRemove = () => true,
  disabled,
}: {
  selected: string[];
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
  exclude?: string[];
  canRemove?: (id: string) => boolean;
  disabled?: boolean;
}) {
  const { person } = useStore();
  const everyone = useApprovedPeople();
  const options = everyone.filter((p) => !selected.includes(p.id) && !exclude.includes(p.id));
  return (
    <div className="watchers">
      {selected.length > 0 && (
        <ul className="watcher-chips">
          {selected.map((id) => {
            const p = person(id);
            return (
              <li key={id} className="watcher-chip">
                <Avatar p={p} size={20} />
                <span className="ellipsis">{displayName(p)}</span>
                {canRemove(id) && (
                  <button type="button" aria-label={`${displayName(p)} 참조 빼기`} onClick={() => onRemove(id)}>
                    ✕
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!disabled && (
        <select
          value=""
          onChange={(e) => {
            if (e.target.value) onAdd(e.target.value);
          }}
          aria-label="참조자 추가"
        >
          <option value="">+ 참조자 추가</option>
          {options.map((p: Profile) => (
            <option key={p.id} value={p.id}>
              {displayName(p)}
              {p.department ? ` (${p.department})` : ''}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/** 업무 상세의 참조자 칸 */
export function TaskWatchers({ task, canEdit }: { task: Task; canEdit: boolean }) {
  const { me, toast } = useStore();
  const [rows, setRows] = useState<{ user_id: string; added_by: string | null }[]>([]);

  const load = useCallback(async () => {
    const { data } = await supabase.from('task_watchers').select('user_id, added_by').eq('task_id', task.id).order('created_at');
    setRows(data ?? []);
  }, [task.id]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('watch-' + task.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_watchers', filter: `task_id=eq.${task.id}` }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [task.id, load]);

  const add = async (id: string) => {
    const { error } = await supabase.from('task_watchers').insert({ task_id: task.id, user_id: id });
    if (error) return toast(errText(error));
    toast('참조자로 넣었어요. 진행 상황을 알림으로 받아요.');
    load();
  };
  const remove = async (id: string) => {
    if (id === me.id && !window.confirm('참조에서 빠질까요? 이 업무가 더는 보이지 않을 수 있어요.')) return;
    const { error } = await supabase.from('task_watchers').delete().match({ task_id: task.id, user_id: id });
    if (error) return toast(errText(error));
    load();
  };

  const isAdmin = me.role === 'admin';
  return (
    <div className="field">
      <span>참조자</span>
      {rows.length === 0 && !canEdit && <small className="muted">없음</small>}
      <WatcherPicker
        selected={rows.map((r) => r.user_id)}
        onAdd={add}
        onRemove={remove}
        exclude={[task.created_by ?? '', task.assignee_id ?? ''].filter(Boolean)}
        canRemove={(id) => id === me.id || isAdmin || task.created_by === me.id || rows.find((r) => r.user_id === id)?.added_by === me.id}
        disabled={!canEdit}
      />
    </div>
  );
}
