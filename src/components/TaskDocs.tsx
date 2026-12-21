import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, errText } from '../supabase';
import { useStore } from '../store';
import type { Task, TaskDoc, TaskDocVersion } from '../types';
import { Avatar, Icon, Modal } from '../ui';
import { displayName, fileSize, shortTime } from '../util';
import { downloadFile, MAX_FILE, uploadToTask } from '../files';
import { DocPreview, previewKind } from './DocPreview';

/** 업무 문서: 받아서 고치고 수정본으로 올리면 판이 쌓인다. 고치는 동안은 잠가서 겹치지 않게 한다. */
export function TaskDocs({ task, onChange, readOnly }: { task: Task; onChange?: () => void; readOnly?: boolean }) {
  const { me, person, toast } = useStore();
  const [docs, setDocs] = useState<TaskDoc[]>([]);
  const [pending, setPending] = useState<{ file: File; doc?: TaskDoc } | null>(null);
  const [drag, setDrag] = useState(false);
  const newInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('task_docs')
      .select('*, task_doc_versions(*)')
      .eq('task_id', task.id)
      .order('updated_at', { ascending: false });
    setDocs(((data as TaskDoc[]) ?? []).map((d) => ({ ...d, task_doc_versions: [...d.task_doc_versions].sort((a, b) => b.version - a.version) })));
  }, [task.id]);

  // 새 판이 올라오면 업무의 기록(타임라인)도 다시 읽는다
  const changed = useRef(onChange);
  changed.current = onChange;
  const reload = useCallback(() => {
    load();
    changed.current?.();
  }, [load]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('docs-' + task.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_docs', filter: `task_id=eq.${task.id}` }, load)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'task_doc_versions', filter: `task_id=eq.${task.id}` }, reload)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [task.id, load, reload]);

  const pick = (file: File | undefined, doc?: TaskDoc) => {
    if (!file || readOnly) return;
    if (file.size > MAX_FILE) return toast('50MB 이하 파일만 올릴 수 있어요.');
    setPending({ file, doc });
  };

  return (
    <section
      className={'docs' + (drag ? ' drag' : '')}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        pick(e.dataTransfer.files[0]);
      }}
    >
      <div className="docs-head">
        <h3 className="sub-h">문서 {docs.length > 0 && <span className="muted">{docs.length}</span>}</h3>
        {!readOnly && (
          <button type="button" className="ghost sm" onClick={() => newInput.current?.click()}>
            <Icon name="clip" size={16} /> 문서 올리기
          </button>
        )}
        <input
          ref={newInput}
          type="file"
          hidden
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      {docs.length === 0 ? (
        <p className="muted small">
          {readOnly ? '올린 문서가 없어요.' : null}
          {!readOnly && "hwp·hwpx·PDF·엑셀 등을 올려 두면 함께 고칠 수 있어요. 받아서 고친 뒤 '수정본 올리기'로 올리면 판 번호와 올린 사람이 남아요."}
        </p>
      ) : (
        <ul className="doc-list">
          {docs.map((d) => (
            <DocCard key={d.id} readOnly={readOnly} d={d} task={task} meId={me.id} isAdmin={me.role === 'admin'} person={person} onUpload={(f) => pick(f, d)} onChanged={load} />
          ))}
        </ul>
      )}
      {pending && <UploadModal task={task} file={pending.file} doc={pending.doc} onClose={() => setPending(null)} onDone={reload} />}
    </section>
  );
}

function DocCard({
  d,
  task,
  meId,
  isAdmin,
  person,
  onUpload,
  onChanged,
  readOnly,
}: {
  readOnly?: boolean;
  d: TaskDoc;
  task: Task;
  meId: string;
  isAdmin: boolean;
  person: ReturnType<typeof useStore>['person'];
  onUpload: (f: File) => void;
  onChanged: () => void;
}) {
  const { toast } = useStore();
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const latest = d.task_doc_versions[0];
  const lockedByMe = d.locked_by === meId;
  const lockedByOther = !!d.locked_by && !lockedByMe;
  const canForceUnlock = lockedByOther && (task.created_by === meId || isAdmin);
  const canDelete = d.created_by === meId || task.created_by === meId || isAdmin;

  const lock = async (on: boolean) => {
    const { error } = await supabase.rpc('set_doc_lock', { p_doc: d.id, p_lock: on });
    if (error) return toast(errText(error));
    if (on) toast('고치는 중으로 표시했어요. 수정본을 올리면 자동으로 풀려요.');
    onChanged();
  };
  const get = (v: TaskDocVersion) => downloadFile(v.file_path, v.file_name, 'task-files').catch(() => toast('파일을 받지 못했어요.'));
  const [viewing, setViewing] = useState<TaskDocVersion | null>(null);
  const canView = (v: TaskDocVersion) => previewKind(v.file_name) !== null;

  return (
    <li className={'doc' + (lockedByOther ? ' locked' : '')}>
      <div className="doc-main">
        <span className="doc-icon">
          <Icon name="file" size={20} />
        </span>
        <span className="grow min0">
          <strong className="ellipsis">{d.title}</strong>
          <small className="muted block">
            {latest ? (
              <>
                <b className="ver">{latest.version}판</b> · {displayName(person(latest.uploaded_by))} · {shortTime(latest.created_at)} · {fileSize(latest.file_size)}
              </>
            ) : (
              '아직 파일이 없어요'
            )}
          </small>
          {latest?.note && <small className="doc-note">“{latest.note}”</small>}
        </span>
      </div>
      {d.locked_by && (
        <p className={'lock-line' + (lockedByMe ? ' mine' : '')}>
          <Icon name="lock" size={14} />
          {lockedByMe ? '내가 고치는 중' : `${displayName(person(d.locked_by))}님이 고치는 중`}
          {d.locked_at && <span className="muted"> · {shortTime(d.locked_at)}부터</span>}
        </p>
      )}
      <div className="row wrap">
        {latest && canView(latest) && (
          <button type="button" className="primary sm" onClick={() => setViewing(latest)}>
            <Icon name="eye" size={14} /> 바로 보기
          </button>
        )}
        {latest && (
          <button type="button" className={(canView(latest) ? 'ghost' : 'primary') + ' sm'} onClick={() => get(latest)}>
            <Icon name="download" size={14} /> 최신본 받기
          </button>
        )}
        {!d.locked_by && !readOnly && (
          <button type="button" className="ghost sm" onClick={() => lock(true)} title="다른 사람이 같은 문서를 동시에 고치지 않게 표시해요">
            <Icon name="edit" size={14} /> 고치기 시작
          </button>
        )}
        {!readOnly && (
          <button type="button" className="ghost sm" disabled={lockedByOther} onClick={() => input.current?.click()}>
            <Icon name="clip" size={14} /> 수정본 올리기
          </button>
        )}
        {(lockedByMe || canForceUnlock) && (
          <button type="button" className="ghost sm" onClick={() => lock(false)}>
            {lockedByMe ? '그만 고치기' : '잠금 풀기'}
          </button>
        )}
        <span className="grow" />
        {d.task_doc_versions.length > 1 && (
          <button type="button" className="link small" onClick={() => setOpen(!open)}>
            판 기록 {d.task_doc_versions.length} {open ? '접기' : '보기'}
          </button>
        )}
        {canDelete && (
          <button
            type="button"
            className="icon-btn sm"
            aria-label="문서 삭제"
            onClick={async () => {
              if (!window.confirm(`'${d.title}' 문서와 모든 판 기록을 지울까요?`)) return;
              const { error } = await supabase.from('task_docs').delete().eq('id', d.id);
              if (error) return toast(errText(error));
              onChanged();
            }}
          >
            <Icon name="trash" size={14} />
          </button>
        )}
        <input
          ref={input}
          type="file"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) onUpload(f);
          }}
        />
      </div>
      {open && (
        <ol className="versions">
          {d.task_doc_versions.map((v) => (
            <li key={v.id}>
              <b className="ver">{v.version}판</b>
              <Avatar p={person(v.uploaded_by)} size={20} />
              <span className="grow min0">
                {displayName(person(v.uploaded_by))} <small className="muted">· {shortTime(v.created_at)} · {fileSize(v.file_size)}</small>
                {v.note && <small className="muted block">“{v.note}”</small>}
              </span>
              {canView(v) && (
                <button type="button" className="icon-btn sm" aria-label={`${v.version}판 바로 보기`} title="바로 보기" onClick={() => setViewing(v)}>
                  <Icon name="eye" size={14} />
                </button>
              )}
              <button type="button" className="icon-btn sm" aria-label={`${v.version}판 받기`} title="받기" onClick={() => get(v)}>
                <Icon name="download" size={14} />
              </button>
            </li>
          ))}
        </ol>
      )}
      {viewing && (
        <DocPreview
          path={viewing.file_path}
          name={viewing.file_name}
          bucket="task-files"
          caption={`${viewing.version}판 · ${displayName(person(viewing.uploaded_by))} · ${shortTime(viewing.created_at)}`}
          onDownload={() => get(viewing)}
          onClose={() => setViewing(null)}
        />
      )}
    </li>
  );
}

function UploadModal({ task, file, doc, onClose, onDone }: { task: Task; file: File; doc?: TaskDoc; onClose: () => void; onDone: () => void }) {
  const { toast } = useStore();
  const [title, setTitle] = useState(file.name.slice(0, 120));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const differentName = !!doc && doc.task_doc_versions[0] && doc.task_doc_versions[0].file_name.split('.').pop() !== file.name.split('.').pop();

  const submit = async () => {
    setBusy(true);
    setErr(null);
    let createdDoc: string | null = null;
    try {
      let docId = doc?.id;
      if (!docId) {
        const { data, error } = await supabase.from('task_docs').insert({ task_id: task.id, title: title.trim() }).select('id').single();
        if (error) throw error;
        docId = createdDoc = (data as { id: string }).id;
      }
      const up = await uploadToTask(task.id, file);
      const { error } = await supabase.from('task_doc_versions').insert({ doc_id: docId, task_id: task.id, note: note.trim(), ...up });
      if (error) throw error;
      toast(doc ? '수정본을 올렸어요.' : '문서를 올렸어요.');
      onDone();
      onClose();
    } catch (e) {
      if (createdDoc) await supabase.from('task_docs').delete().eq('id', createdDoc);
      setErr(errText(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={doc ? `수정본 올리기 · ${doc.title}` : '문서 올리기'}
      onClose={onClose}
      footer={
        <>
          {err && <p className="error grow">{err}</p>}
          <button type="button" className="ghost" onClick={onClose}>
            취소
          </button>
          <button type="button" className="primary" disabled={busy || (!doc && !title.trim())} onClick={submit}>
            {busy ? '올리는 중…' : doc ? `${(doc.latest_version || 0) + 1}판으로 올리기` : '올리기'}
          </button>
        </>
      }
    >
      <p className="file-pick">
        <Icon name="file" size={18} /> <span className="grow ellipsis">{file.name}</span> <small className="muted">{fileSize(file.size)}</small>
      </p>
      {!doc && (
        <label className="field">
          <span>문서 이름</span>
          <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </label>
      )}
      <label className="field">
        <span>{doc ? '무엇을 고쳤나요 (선택)' : '메모 (선택)'}</span>
        <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder={doc ? '예: 2쪽 예산표 수정' : '예: 초안입니다. 검토 부탁해요'} autoFocus />
      </label>
      {differentName && <p className="hint">이전 판과 파일 형식이 달라요. 같은 문서의 수정본이 맞는지 확인해 주세요.</p>}
      <p className="muted small">업무를 요청한 사람과 담당자에게 알림이 가요.</p>
    </Modal>
  );
}
