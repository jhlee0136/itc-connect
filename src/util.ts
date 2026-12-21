import type { Priority, TaskStatus } from './types';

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
