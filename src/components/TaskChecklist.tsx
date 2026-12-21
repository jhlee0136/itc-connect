import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, errText } from '../supabase';
import { useStore } from '../store';
import { Icon } from '../ui';
import { displayName, shortTime } from '../util';

export interface CheckItem {
  id: string;
  task_id: string;
  body: string;
  done: boolean;
  done_by: string | null;
  done_at: string | null;
  position: number;
  created_by: string | null;
  created_at: string;
}

/** 업무 안의 세부 할 일. 누구나(업무를 볼 수 있는 사람) 추가·체크·순서 변경·삭제 */
export function TaskChecklist({ taskId, readOnly }: { taskId: string; readOnly?: boolean }) {
  const { person, toast } = useStore();
  const [items, setItems] = useState<CheckItem[]>([]);
  const [text, setText] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [hideDone, setHideDone] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.from('task_checklist').select('*').eq('task_id', taskId).order('position');
    setItems((data as CheckItem[]) ?? []);
  }, [taskId]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('check-' + taskId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_checklist', filter: `task_id=eq.${taskId}` }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [taskId, load]);

  const run = async (p: PromiseLike<{ error: unknown }>) => {
    const { error } = await p;
    if (error) toast(errText(error));
    load();
  };

  const add = async (raw = text) => {
    // 여러 줄을 붙여 넣으면 줄마다 하나씩
    const lines = raw
      .split(/\r?\n/)
      .map((s) => s.replace(/^\s*([-*•·]|\d+[.)]|\[[ xX]?\])\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 30);
    if (!lines.length) return;
    const base = (items[items.length - 1]?.position ?? Date.now() / 1000) + 1;
    setText('');
    await run(supabase.from('task_checklist').insert(lines.map((body, i) => ({ task_id: taskId, body: body.slice(0, 200), position: base + i }))));
    input.current?.focus();
  };

  const toggle = (it: CheckItem) => {
    setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, done: !x.done } : x)));
    run(supabase.from('task_checklist').update({ done: !it.done }).eq('id', it.id));
  };

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= items.length) return;
    const a = items[i];
    const b = items[j];
    setItems((xs) => {
      const c = [...xs];
      [c[i], c[j]] = [c[j], c[i]];
      return c;
    });
    run(
      Promise.all([
        supabase.from('task_checklist').update({ position: b.position }).eq('id', a.id),
        supabase.from('task_checklist').update({ position: a.position }).eq('id', b.id),
      ]).then((rs) => ({ error: rs.find((r) => r.error)?.error ?? null })),
    );
  };

  const saveEdit = (it: CheckItem) => {
    const body = editText.trim();
    setEditId(null);
    if (!body || body === it.body) return;
    run(supabase.from('task_checklist').update({ body: body.slice(0, 200) }).eq('id', it.id));
  };

  const done = items.filter((x) => x.done).length;
  const pct = items.length ? Math.round((done / items.length) * 100) : 0;
  const list = hideDone ? items.filter((x) => !x.done) : items;
  if (readOnly && items.length === 0) return null;

  return (
    <section className="checklist">
      <div className="docs-head">
        <h3 className="sub-h">
          세부 할 일 {items.length > 0 && <span className="muted">{done}/{items.length}</span>}
        </h3>
        {done > 0 && (
          <button type="button" className="link small" onClick={() => setHideDone(!hideDone)}>
            {hideDone ? `완료 ${done}개 보기` : '완료 숨기기'}
          </button>
        )}
      </div>
      {items.length > 0 && (
        <div className="check-progress" aria-label={`진행률 ${pct}%`}>
          <span style={{ width: pct + '%' }} className={pct === 100 ? 'full' : ''} />
        </div>
      )}
      <ul className="check-list">
        {list.map((it) => {
          const i = items.indexOf(it);
          return (
            <li key={it.id} className={it.done ? 'done' : ''}>
              <input type="checkbox" checked={it.done} disabled={readOnly} onChange={() => toggle(it)} aria-label={it.body} />
              {editId === it.id && !readOnly ? (
                <input
                  className="check-edit"
                  value={editText}
                  maxLength={200}
                  autoFocus
                  onChange={(e) => setEditText(e.target.value)}
                  onBlur={() => saveEdit(it)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveEdit(it);
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setEditId(null);
                    }
                  }}
                />
              ) : (
                <span
                  className="check-body"
                  onDoubleClick={() => {
                    if (readOnly) return;
                    setEditId(it.id);
                    setEditText(it.body);
                  }}
                >
                  {it.body}
                  {it.done && it.done_by && (
                    <small className="muted">
                      {' '}
                      · {displayName(person(it.done_by))} {it.done_at && shortTime(it.done_at)}
                    </small>
                  )}
                </span>
              )}
              {!readOnly && <span className="check-tools">
                <button type="button" className="icon-btn xs" aria-label="위로" disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button type="button" className="icon-btn xs" aria-label="아래로" disabled={i === items.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </button>
                <button
                  type="button"
                  className="icon-btn xs"
                  aria-label="고치기"
                  onClick={() => {
                    setEditId(it.id);
                    setEditText(it.body);
                  }}
                >
                  <Icon name="edit" size={13} />
                </button>
                <button type="button" className="icon-btn xs" aria-label="지우기" onClick={() => run(supabase.from('task_checklist').delete().eq('id', it.id))}>
                  <Icon name="trash" size={13} />
                </button>
              </span>}
            </li>
          );
        })}
      </ul>
      {!readOnly && <form
        className="check-add"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Icon name="plus" size={16} />
        <input
          ref={input}
          value={text}
          maxLength={200}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            // 여러 줄 목록을 붙여 넣으면 바로 줄마다 추가
            const t = e.clipboardData.getData('text');
            if (/\r?\n/.test(t.trim())) {
              e.preventDefault();
              add((text ? text + '\n' : '') + t);
            }
          }}
          placeholder={items.length ? '세부 할 일 추가 (Enter · 여러 줄 붙여 넣기 가능)' : '세부 할 일을 나눠 적어 보세요 (예: 자료 모으기 → Enter)'}
        />
        <button type="submit" className="ghost sm" disabled={!text.trim()}>
          추가
        </button>
      </form>}
    </section>
  );
}
