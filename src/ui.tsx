import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Profile } from './types';
import { awayOf, displayName, parseBody } from './util';

// ── 아이콘 (선 1.8px, 24 격자) ─────────────────────────
const PATHS: Record<string, string> = {
  chat: 'M4 5h16v11H9l-5 4z',
  task: 'M9 11l2 2 4-4M5 4h14v16H5z',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  lunch: 'M7 3v8M5 3v5a2 2 0 004 0V3M7 11v10M17 3c-2 2-2 6 0 8v10',
  bell: 'M6 16V11a6 6 0 0112 0v5l2 2H4zM10 20a2 2 0 004 0',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  plus: 'M12 5v14M5 12h14',
  back: 'M15 5l-7 7 7 7',
  chevron: 'M9 6l6 6-6 6',
  close: 'M6 6l12 12M18 6L6 18',
  send: 'M4 12l16-8-6 16-3-7z',
  clip: 'M16 8l-7 7a2 2 0 01-3-3l8-8a4 4 0 016 6l-8 8a6 6 0 01-9-9l7-7',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  reply: 'M9 7L4 12l5 5M4 12h10a6 6 0 016 6',
  smile: 'M12 21a9 9 0 100-18 9 9 0 000 18zM9 10h.01M15 10h.01M8.5 14.5a4 4 0 007 0',
  pin: 'M12 21s-7-6-7-12a7 7 0 0114 0c0 6-7 12-7 12zM12 11a2 2 0 100-4 2 2 0 000 4z',
  megaphone: 'M3 11v2l11 5V6zM14 8h3a4 4 0 010 8h-3M6 14v4a2 2 0 004 0',
  poll: 'M5 20V10M12 20V4M19 20v-7',
  people: 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2 20a7 7 0 0114 0M16 4a3.5 3.5 0 010 7M18 14a6 6 0 014 6',
  lock: 'M6 11h12v10H6zM8 11V7a4 4 0 018 0v4',
  check: 'M5 12l5 5 9-10',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  bellOff: 'M6 16V11a6 6 0 019-5.2M18 11v5l2 2H8M10 20a2 2 0 004 0M3 3l18 18',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  board: 'M4 4h5v16H4zM10 4h5v10h-5zM16 4h4v13h-4z',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
  'eye-off': 'M3 3l18 18M10.6 5.1A10 10 0 0112 5c6.5 0 10 7 10 7a17 17 0 01-3.2 4M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 005.4-1.6M9.9 9.9a3 3 0 004.2 4.2',
  // 부재 상태
  coffee: 'M5 9h11v5a5 5 0 01-5 5h-1a5 5 0 01-5-5zM16 11h1.5a2.5 2.5 0 010 5H16M8 3v3M12 3v3',
  sun: 'M12 16a4 4 0 100-8 4 4 0 000 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  plane: 'M21 15.5L13 11V5.5a1.5 1.5 0 00-3 0V11l-8 4.5V17l8-2v4l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-4l8 2z',
  book: 'M4 19V5a2 2 0 012-2h13v15H6a2 2 0 00-2 2 2 2 0 002 2h13',
  home: 'M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-5h4v5',
  medical: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 8v8M8 12h8',
};

export function Icon({ name, size = 20, className }: { name: keyof typeof PATHS | string; size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}

// ── 프로필 사진 ───────────────────────────────────
const TONES = ['#3b70b6', '#2f8f83', '#8a5cc2', '#c26a3a', '#4f7d2f', '#b4456b', '#5a6b84'];
export function Avatar({
  p,
  size = 36,
}: {
  p: (Pick<Profile, 'id' | 'name' | 'avatar_url'> & Partial<Pick<Profile, 'away_kind' | 'away_from' | 'away_until' | 'away_note'>>) | null | undefined;
  size?: number;
}) {
  const [broken, setBroken] = useState(false);
  const name = p?.name || '?';
  const tone = TONES[(p?.id ?? '').split('').reduce((n, c) => n + c.charCodeAt(0), 0) % TONES.length];
  const style = { width: size, height: size, fontSize: Math.round(size * 0.42) };
  const face =
    p?.avatar_url && !broken ? (
      <img className="avatar" style={style} src={p.avatar_url} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    ) : (
      <span className="avatar" style={{ ...style, background: tone }} aria-hidden="true">
        {name.slice(0, 1)}
      </span>
    );
  // 부재 중이면 오른쪽 아래에 작은 표시 (작은 아바타에는 생략)
  const away = size >= 24 ? awayOf(p) : null;
  if (!away) return face;
  return (
    <span className="avatar-wrap" style={{ width: size, height: size }} title={`${name} · ${away.text}`}>
      {face}
      <span
        className={'away-dot k-' + away.kind}
        style={{ width: Math.max(9, Math.round(size * 0.3)), height: Math.max(9, Math.round(size * 0.3)) }}
        aria-label={away.label}
      />
    </span>
  );
}

/** 이름 옆 부재 표시 */
export function AwayTag({ p }: { p: Partial<Pick<Profile, 'away_kind' | 'away_from' | 'away_until' | 'away_note'>> | null | undefined }) {
  const a = awayOf(p);
  if (!a) return null;
  return (
    <small className={'away-tag k-' + a.kind} title={a.text}>
      <Icon name={a.icon} size={12} /> {a.label}
      {a.period && ` ${a.period}`}
    </small>
  );
}

// ── 팝업 창 ───────────────────────────────────────
export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="닫기">
            <Icon name="close" />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} size={28} />
      <p className="empty-title">{title}</p>
      {children && <div className="empty-sub">{children}</div>}
    </div>
  );
}

export function Spinner() {
  return <div className="spinner" role="status" aria-label="불러오는 중" />;
}

// ── 사람 고르기 ─────────────────────────────────────
export function PersonPicker({
  people,
  selected,
  onChange,
  exclude = [],
  single,
}: {
  people: Profile[];
  selected: string[];
  onChange: (ids: string[]) => void;
  exclude?: string[];
  single?: boolean;
}) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return people
      .filter((p) => !exclude.includes(p.id))
      .filter((p) => !k || [p.name, p.email, p.department, p.title].some((v) => v?.toLowerCase().includes(k)));
  }, [people, q, exclude]);
  const toggle = (id: string) => {
    if (single) return onChange(selected[0] === id ? [] : [id]);
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  };
  return (
    <div className="picker">
      <label className="search-box">
        <Icon name="search" size={16} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름, 부서, 이메일로 찾기" />
      </label>
      <ul className="picker-list">
        {list.map((p) => (
          <li key={p.id}>
            <button type="button" className={'picker-row' + (selected.includes(p.id) ? ' on' : '')} onClick={() => toggle(p.id)}>
              <Avatar p={p} size={32} />
              <span className="grow">
                <strong>{displayName(p)}</strong>
                <small>{[p.department, p.title].filter(Boolean).join(' · ') || p.email}</small>
              </span>
              <span className="check" aria-hidden="true">
                {selected.includes(p.id) && <Icon name="check" size={16} />}
              </span>
            </button>
          </li>
        ))}
        {list.length === 0 && <li className="muted pad">찾는 사람이 없어요.</li>}
      </ul>
    </div>
  );
}

// ── @멘션 입력창 ────────────────────────────────────
// 화면에는 "@홍길동 " 으로 보이고, 보낼 때 @[홍길동](id) 로 바꾼다
export function useMentionText() {
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<{ name: string; id: string }[]>([]);
  const encode = () => {
    let out = text;
    // 긴 이름부터 바꿔야 "@김" 이 "@김철수" 를 먹지 않는다
    [...picked]
      .sort((a, b) => b.name.length - a.name.length)
      .forEach(({ name, id }) => {
        // 이름에 [ ] ( ) 가 있으면(예: 김미영[사업통합관리팀]) 멘션 표시가 깨져 알림이 안 가므로 빼고 적는다
        const safe = name.replace(/[[\]()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
        out = out.split('@' + name).join(`@[${safe}](${id})`);
      });
    return out.trim();
  };
  const reset = () => {
    setText('');
    setPicked([]);
  };
  return { text, setText, picked, setPicked, encode, reset };
}

export function MentionInput({
  state,
  candidates,
  allowAll,
  placeholder,
  onSubmit,
  onPaste,
  rows = 1,
  autoFocus,
  disabled,
}: {
  state: ReturnType<typeof useMentionText>;
  candidates: Profile[];
  allowAll?: boolean;
  placeholder?: string;
  onSubmit: () => void;
  onPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  rows?: number;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);

  const options = useMemo(() => {
    if (query === null) return [];
    const k = query.toLowerCase();
    const all = allowAll ? [{ id: 'all', name: '모두', sub: '이 방의 모든 사람' }] : [];
    const ppl = candidates.map((p) => ({ id: p.id, name: displayName(p), sub: p.department ?? '' }));
    return [...all, ...ppl].filter((o) => o.name.toLowerCase().includes(k)).slice(0, 6);
  }, [query, candidates, allowAll]);

  // 높이 자동 조절
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 160) + 'px';
  }, [state.text]);

  const detect = (value: string, caret: number) => {
    const m = /(^|\s)@([^\s@]{0,20})$/.exec(value.slice(0, caret));
    setQuery(m ? m[2] : null);
    setIdx(0);
  };

  const choose = (o: { id: string; name: string }) => {
    const el = ref.current!;
    const caret = el.selectionStart;
    const before = state.text.slice(0, caret).replace(/@([^\s@]{0,20})$/, '@' + o.name + ' ');
    const next = before + state.text.slice(caret);
    state.setText(next);
    if (!state.picked.some((p) => p.id === o.id)) state.setPicked([...state.picked, { id: o.id, name: o.name }]);
    setQuery(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(before.length, before.length);
    });
  };

  return (
    <div className="mention-wrap">
      {options.length > 0 && (
        <ul className="mention-pop" role="listbox">
          {options.map((o, i) => (
            <li key={o.id}>
              <button
                type="button"
                role="option"
                aria-selected={i === idx}
                className={i === idx ? 'on' : ''}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(o);
                }}
              >
                <strong>@{o.name}</strong>
                {o.sub && <small>{o.sub}</small>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={ref}
        rows={rows}
        value={state.text}
        disabled={disabled}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onPaste={onPaste}
        onChange={(e) => {
          state.setText(e.target.value);
          detect(e.target.value, e.target.selectionStart);
        }}
        onKeyDown={(e) => {
          if (options.length) {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              return setIdx((idx + 1) % options.length);
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              return setIdx((idx - 1 + options.length) % options.length);
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              return choose(options[idx]);
            }
            if (e.key === 'Escape') return setQuery(null);
          }
          // 한글 조합 중 Enter 는 무시 (마지막 글자가 두 번 들어가는 문제)
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onSubmit();
          }
        }}
        onBlur={() => setTimeout(() => setQuery(null), 150)}
      />
    </div>
  );
}

/** 본문 표시: 멘션은 강조, 링크는 새 창 */
export function Body({ text, meId }: { text: string; meId?: string }) {
  return (
    <>
      {parseBody(text).map((p, i) =>
        p.kind === 'text' ? (
          <span key={i}>{p.text}</span>
        ) : p.kind === 'link' ? (
          <a key={i} href={p.url} target="_blank" rel="noreferrer noopener">
            {p.url}
          </a>
        ) : (
          <span key={i} className={'mention' + (p.id === meId || p.id === 'all' ? ' me' : '')}>
            @{p.name}
          </span>
        ),
      )}
    </>
  );
}

export async function confirmAsk(text: string) {
  return window.confirm(text);
}
