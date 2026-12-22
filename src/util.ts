import type { AwayKind, Priority, Profile, TaskStatus } from './types';

const pad = (n: number) => String(n).padStart(2, '0');

export function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** 목록용 짧은 시각: 오늘이면 오후 3:05, 올해면 12/21, 아니면 2025.12.21 */
export function shortTime(iso: string | null | undefined) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  if (sameDay(d, now)) return clock(d);
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return '어제';
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}/${d.getDate()}`;
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
}

export function clock(d: Date) {
  const h = d.getHours();
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${pad(d.getMinutes())}`;
}

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

export function dayLabel(d: Date) {
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEK[d.getDay()]}요일`;
}

export function dateTime(iso: string | null | undefined) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEK[d.getDay()]}) ${clock(d)}`;
}

/** 마감까지 남은 시간 표시와 상태 */
export function dueInfo(iso: string | null, done: boolean): { text: string; tone: 'late' | 'soon' | 'ok' } | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - Date.now();
  const text = dateTime(iso);
  if (done) return { text, tone: 'ok' };
  if (ms < 0) return { text: `${text} · 지남`, tone: 'late' };
  if (ms < 24 * 3600 * 1000) return { text: `${text} · 오늘까지`, tone: 'soon' };
  return { text, tone: 'ok' };
}

/** <input type="datetime-local"> 값 ↔ ISO */
export function toLocalInput(iso: string | null | undefined) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function fromLocalInput(v: string) {
  return v ? new Date(v).toISOString() : null;
}

export function fileSize(n: number | null) {
  if (!n) return '';
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

export const STATUS_LABEL: Record<TaskStatus, string> = { todo: '할 일', doing: '진행 중', review: '검토 요청', done: '완료' };
export const STATUS_ORDER: TaskStatus[] = ['todo', 'doing', 'review', 'done'];
/** 직책은 이 다섯 가지 중 하나 (관리자만 정한다) */
export const TITLES = ['담당', '팀장', '센터장', '부처장', '처장'] as const;
/** 팀장 이상이면 자기 부서 업무 현황을 볼 수 있다 */
export const isLeadTitle = (t: string | null | undefined) => t === '팀장' || t === '센터장' || t === '부처장' || t === '처장';
export const canSeeDashboard = (p: { role: string; title: string | null }) => p.role === 'admin' || isLeadTitle(p.title);

export const PRIORITY_LABEL: Record<Priority, string> = { low: '낮음', normal: '보통', high: '높음', urgent: '긴급' };

// ── 멘션 ─────────────────────────────────────────────
// 저장 형식: @[이름](사용자 id) / @[모두](all)
export const MENTION_RE = /@\[([^\]]{1,40})\]\(([0-9a-f-]{36}|all)\)/g;

export type Part = { kind: 'text'; text: string } | { kind: 'mention'; name: string; id: string } | { kind: 'link'; url: string };

export function parseBody(body: string): Part[] {
  const out: Part[] = [];
  let last = 0;
  for (const m of body.matchAll(MENTION_RE)) {
    if (m.index! > last) out.push(...linkify(body.slice(last, m.index)));
    out.push({ kind: 'mention', name: m[1], id: m[2] });
    last = m.index! + m[0].length;
  }
  if (last < body.length) out.push(...linkify(body.slice(last)));
  return out;
}

function linkify(text: string): Part[] {
  const out: Part[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"']+/g)) {
    if (m.index! > last) out.push({ kind: 'text', text: text.slice(last, m.index) });
    out.push({ kind: 'link', url: m[0] });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}

export function plainText(body: string) {
  return body.replace(MENTION_RE, '@$1');
}

export const isImage = (t: string | null) => !!t && t.startsWith('image/');

export function displayName(p: { name?: string | null; email?: string | null } | null | undefined) {
  if (!p) return '알 수 없음';
  return p.name || p.email?.split('@')[0] || '이름 없음';
}

// ── 업무 시간 (한국 시각 08:00~19:00) ──────────────────────
const seoulParts = (d = new Date()) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;

/** 지금이 업무 시간(08:00 이상 19:00 미만)인가 */
export function isWorkHours(d = new Date()) {
  const h = Number(seoulParts(d).hour);
  return h >= 8 && h < 19;
}

/** 한국 날짜 'YYYY-MM-DD' */
export function seoulDate(d = new Date()) {
  const p = seoulParts(d);
  return `${p.year}-${p.month}-${p.day}`;
}

// ── 부재·휴가 상태 ──
export const AWAY_LABEL: Record<AwayKind, string> = {
  brief: '잠시 자리 비움',
  vacation: '휴가',
  out: '외근',
  trip: '출장',
  training: '교육',
  remote: '재택',
  sick: '병가',
};
/** 부재 종류별 선 아이콘 이름 (ui.tsx Icon) */
export const AWAY_ICON: Record<AwayKind, string> = {
  brief: 'coffee',
  vacation: 'sun',
  out: 'pin',
  trip: 'plane',
  training: 'book',
  remote: 'home',
  sick: 'medical',
};

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 기간 문구: "12/24~12/26", "12/24", "12/26까지" */
export function awayPeriod(from?: string | null, until?: string | null) {
  if (from && until) return from === until ? md(from) : `${md(from)}~${md(until)}`;
  if (until) return `${md(until)}까지`;
  if (from) return `${md(from)}부터`;
  return '';
}

/**
 * 지금 부재 중이면 표시할 정보.
 * - 잠시 자리 비움: 날짜 없이 직접 켜고 끔
 * - 휴가·출장 등: 시작일 전이면 아직 표시 안 함(upcoming), 종료일이 지나면 자동으로 끝
 */
export function awayOf(p: Partial<Pick<Profile, 'away_kind' | 'away_from' | 'away_until' | 'away_note'>> | null | undefined) {
  if (!p?.away_kind) return null;
  const today = seoulDate();
  if (p.away_until && p.away_until < today) return null;
  if (p.away_from && p.away_from > today) return null;
  const kind = p.away_kind;
  const label = AWAY_LABEL[kind];
  const period = kind === 'brief' ? '' : awayPeriod(p.away_from, p.away_until);
  const text = [label, period, p.away_note].filter(Boolean).join(' · ');
  return { kind, label, icon: AWAY_ICON[kind], period, text };
}

/** 앞으로 잡힌(아직 시작 전) 부재 */
export function awayUpcoming(p: Partial<Pick<Profile, 'away_kind' | 'away_from' | 'away_until'>> | null | undefined) {
  if (!p?.away_kind || !p.away_from) return null;
  return p.away_from > seoulDate() ? `${AWAY_LABEL[p.away_kind]} 예정 · ${awayPeriod(p.away_from, p.away_until)}` : null;
}

/** 대화 글에서 날짜·시각을 짐작한다 ("내일 오후 3시", "12/24 14:00", "12월 24일", "다음주 화요일"). 못 찾으면 null */
export function guessWhen(text: string, now = new Date()): Date | null {
  const t = text.replace(/\s+/g, ' ');
  let d: Date | null = null;
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const add = (n: number) => {
    const x = new Date(base);
    x.setDate(x.getDate() + n);
    return x;
  };
  let m: RegExpMatchArray | null;
  if (/오늘/.test(t)) d = add(0);
  else if (/내일/.test(t)) d = add(1);
  else if (/모레/.test(t)) d = add(2);
  if ((m = t.match(/(?<![\d.])(?:(\d{4})[.\-/년]\s*)?(\d{1,2})\s*(?:월|[./\-])\s*(\d{1,2})(?![\d%.억만천원명개])\s*일?/))) {
    const mo = +m[2], da = +m[3];
    if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
      const y = m[1] ? +m[1] : now.getFullYear();
      d = new Date(y, mo - 1, da);
      if (!m[1] && d < base && base.getTime() - d.getTime() > 60 * 86400000) d.setFullYear(y + 1);
    }
  } else if ((m = t.match(/(이번\s*주|다음\s*주|담주)?\s*([월화수목금토일])요일/))) {
    const want = '일월화수목금토'.indexOf(m[2]);
    const next = !!m[1] && !/이번/.test(m[1]);
    if (next) {
      const monday = add(((1 - base.getDay() + 7) % 7) || 7);
      d = new Date(monday);
      d.setDate(monday.getDate() + ((want + 6) % 7));
    } else d = add((want - base.getDay() + 7) % 7);
  }
  let h: number | null = null;
  let mi = 0;
  if ((m = t.match(/(오전|오후|아침|저녁|밤)?\s*(\d{1,2})\s*시\s*(?:(\d{1,2})\s*분|(반))?/))) {
    h = +m[2];
    mi = m[3] ? +m[3] : m[4] ? 30 : 0;
    if (m[1] && /오후|저녁|밤/.test(m[1]) && h < 12) h += 12;
    else if (!m[1] && h >= 1 && h <= 6) h += 12; // 업무 시간: "3시" → 15시
  } else if ((m = t.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/))) {
    h = +m[1];
    mi = +m[2];
  }
  if (!d && h === null) return null;
  const r = d ?? add(0);
  r.setHours(h ?? 10, h === null ? 0 : mi, 0, 0);
  return r;
}
