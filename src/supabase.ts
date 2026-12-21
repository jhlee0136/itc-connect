import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

if (!url || !key) throw new Error('.env 에 VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY 를 넣어 주세요.');

export const supabase = createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
});

// 같은 이름의 실시간 채널을 두 화면이 동시에 열면 서로 꼬이므로 이름마다 꼬리표를 붙인다
const openChannel = supabase.channel.bind(supabase);
supabase.channel = ((name: string, opts?: Parameters<typeof openChannel>[1]) =>
  openChannel(`${name}:${Math.random().toString(36).slice(2, 8)}`, opts)) as typeof supabase.channel;

/** Supabase 오류를 사람이 읽을 문장으로 */
export function errText(e: unknown): string {
  const m = (e as { message?: string })?.message ?? String(e);
  if (/Failed to fetch|NetworkError/i.test(m)) return '서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.';
  if (/row-level security|permission denied/i.test(m)) return '권한이 없어요.';
  if (/JWT|session/i.test(m)) return '로그인이 만료됐어요. 다시 로그인해 주세요.';
  return m;
}
