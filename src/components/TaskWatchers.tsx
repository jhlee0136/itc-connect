import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, errText } from '../supabase';
import { useApprovedPeople, useStore } from '../store';
import type { Profile, Task } from '../types';
import { Avatar, Icon } from '../ui';
import { displayName } from '../util';

/** 승인된 사람들의 부서명과 인원 (내 정보의 부서명이 같으면 한 부서) */
export function useDepartments() {
  const everyone = useApprovedPeople();
  return useMemo(() => {
    const m = new Map<string, number>();
    everyone.forEach((p) => {
      const d = p.department?.trim();
      if (d) m.set(d, (m.get(d) ?? 0) + 1);
    });
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ko')).map(([name, count]) => ({ name, count }));
  }, [everyone]);
}

/** 참조자 고르기: 부서 또는 사람. 고른 것은 칩으로 보인다 */
export function WatcherPicker({
  selected,
  depts = [],
  onAdd,
  onRemove,
  onAddDept,
  onRemoveDept,
  exclude = [],
  canRemove = () => true,
  canRemoveDept = () => true,
  disabled,
}: {
  selected: string[];
  depts?: string[];
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
  onAddDept?: (d: string) => void;
  onRemoveDept?: (d: string) => void;
  exclude?: string[];
  canRemove?: (id: string) => boolean;
  canRemoveDept?: (d: string) => boolean;
  disabled?: boolean;
}) {
  const { person } = useStore();
  const everyone = useApprovedPeople();
  const allDepts = useDepartments();
  const options = everyone.filter((p) => !selected.includes(p.id) && !exclude.includes(p.id));
  const deptOptions = allDepts.filter((d) => !depts.includes(d.name));
  const count = (d: string) => allDepts.find((x) => x.name === d)?.count ?? 0;
  return (
    <div className="watchers">
      {(selected.length > 0 || depts.length > 0) && (
        <ul className="watcher-chips">
          {depts.map((d) => (
            <li key={'d:' + d} className="watcher-chip dept" title="이 부서 사람은 모두 보고 알림을 받아요 (나중에 들어온 사람 포함)">
              <span className="dept-ico">
                <Icon name="people" size={13} />
              </span>
              <span className="ellipsis">
                {d} <small className="muted">{count(d)}명</small>
              </span>
              {onRemoveDept && canRemoveDept(d) && (
                <button type="button" aria-label={`${d} 부서 참조 빼기`} onClick={() => onRemoveDept(d)}>
                  ✕
                </button>
              )}
            </li>
          ))}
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
            const v = e.target.value;
            if (!v) return;
            if (v.startsWith('dept:')) onAddDept?.(v.slice(5));
            else onAdd(v);
          }}
          aria-label="참조자 추가"
        >
          <option value="">{onAddDept ? '+ 참조자 추가 (부서·사람)' : '+ 참조자 추가'}</option>
          {onAddDept && deptOptions.length > 0 && (
            <optgroup label="부서 (부서 사람 모두)">
              {deptOptions.map((d) => (
                <option key={d.name} value={'dept:' + d.name}>
                  {d.name} · {d.count}명
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="사람">
            {options.map((p: Profile) => (
              <option key={p.id} value={p.id}>
                {displayName(p)}
                {p.department ? ` (${p.department})` : ''}
              </option>
            ))}
          </optgroup>
        </select>
      )}
    </div>
  );
}

/** 업무 상세의 참조자 칸 */
export function TaskWatchers({ task, canEdit }: { task: Task; canEdit: boolean }) {
  const { me, toast } = useStore();
  const [rows, setRows] = useState<{ user_id: string; added_by: string | null }[]>([]);
  const [depts, setDepts] = useState<string[]>([]);

  const load = useCallback(async () => {
    const [w, d] = await Promise.all([
      supabase.from('task_watchers').select('user_id, added_by').eq('task_id', task.id).order('created_at'),
      supabase.from('task_watch_depts').select('department').eq('task_id', task.id).order('created_at'),
    ]);
    setRows(w.data ?? []);
    setDepts((d.data ?? []).map((x: { department: string }) => x.department));
  }, [task.id]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('watch-' + task.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_watchers', filter: `task_id=eq.${task.id}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_watch_depts', filter: `task_id=eq.${task.id}` }, load)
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
  const addDept = async (d: string) => {
    const { error } = await supabase.from('task_watch_depts').insert({ task_id: task.id, department: d });
    if (error) return toast(errText(error));
    toast(`${d} 부서를 참조로 넣었어요. 부서 사람 모두 알림을 받아요.`);
    load();
  };
  const removeDept = async (d: string) => {
    const { error } = await supabase.from('task_watch_depts').delete().match({ task_id: task.id, department: d });
    if (error) return toast(errText(error));
    load();
  };

  const isAdmin = me.role === 'admin';
  return (
    <div className="field">
      <span>참조자</span>
      {rows.length === 0 && depts.length === 0 && !canEdit && <small className="muted">없음</small>}
      <WatcherPicker
        selected={rows.map((r) => r.user_id)}
        depts={depts}
        onAdd={add}
        onRemove={remove}
        onAddDept={addDept}
        onRemoveDept={removeDept}
        exclude={[task.created_by ?? '', task.assignee_id ?? ''].filter(Boolean)}
        canRemove={(id) => id === me.id || isAdmin || task.created_by === me.id || rows.find((r) => r.user_id === id)?.added_by === me.id}
        canRemoveDept={() => canEdit || isAdmin}
        disabled={!canEdit}
      />
    </div>
  );
}
