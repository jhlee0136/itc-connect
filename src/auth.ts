import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import type { Profile } from './types';
import { disablePush } from './push';
import { setBadge } from './badge';

/** 로그인 세션과 내 프로필(승인 상태 포함) */
export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Profile | null>(null);
  const [ready, setReady] = useState(false);

  const loadMe = useCallback(async (s: Session | null) => {
    if (!s) {
      setMe(null);
      setReady(true);
      return;
    }
    const { data } = await supabase.from('profiles').select('*').eq('id', s.user.id).maybeSingle();
    setMe((data as Profile) ?? null);
    setReady(true);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      loadMe(data.session);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') loadMe(s);
    });
    return () => sub.subscription.unsubscribe();
  }, [loadMe]);

  // 승인 대기 중이면 관리자가 승인하는 순간 바로 바뀌게
  useEffect(() => {
    if (!session) return;
    const ch = supabase
      .channel('me-' + session.user.id)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${session.user.id}` }, (p) =>
        setMe(p.new as Profile),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [session]);

  return { session, me, setMe, ready, reload: () => loadMe(session) };
}

const redirectTo = () => window.location.origin + window.location.pathname;

/** 이 앱은 학교 계정으로만 쓴다 (DB 에서도 막는다) */
export const ORG_DOMAIN = 'inhatc.ac.kr';

export async function signInWithGoogle() {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    // hd: Google 계정 선택 화면에 학교 계정만 보이게 한다
    options: { redirectTo: redirectTo(), queryParams: { prompt: 'select_account', hd: ORG_DOMAIN } },
  });
  if (error) throw error;
}

/** 로그인에서 돌아왔는데 실패했으면 그 이유 (앱이 뜰 때 한 번만 읽고 주소를 정리한다) */
let loginError: string | null | undefined;
export function takeLoginError(): string | null {
  if (loginError === undefined) loginError = readLoginError();
  return loginError;
}
function readLoginError(): string | null {
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const desc = url.searchParams.get('error_description') ?? hash.get('error_description');
  const code = url.searchParams.get('error') ?? hash.get('error');
  if (!desc && !code) return null;
  window.history.replaceState(null, '', url.origin + url.pathname);
  if (desc?.includes('ITC_DOMAIN_NOT_ALLOWED') || desc?.toLowerCase().includes('database error saving new user'))
    return `학교 계정(@${ORG_DOMAIN})으로만 로그인할 수 있어요.`;
  if (code === 'access_denied') return '로그인을 취소했어요.';
  return '로그인하지 못했어요. 잠시 뒤 다시 해 주세요.';
}

export async function signOut() {
  await disablePush().catch(console.error);
  await setBadge(0);
  await supabase.auth.signOut();
  window.location.hash = '#/';
}
