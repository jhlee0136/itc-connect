// 휴대폰·PC 푸시 알림 켜고 끄기. 보내는 일은 DB 트리거 → supabase/functions/push 가 한다
import { supabase } from './supabase';

// 공개 키는 비밀이 아니다. DB push_config.vapid_public 과 같아야 한다
const PUBLIC_KEY = 'BKwcwPmGswtHYDi8OnFIKGXD-Lq0dnpb5v8w2N2S98kpTKFhV3i8SEUlfbWBPz5-Xt3G9kiM3ZzH1w8PKsVfYtk';

// 아이폰은 홈 화면에 추가한 앱에서만 푸시가 된다
export const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

const keyBytes = () => {
  const b64 = PUBLIC_KEY.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

export async function registerSW() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('./sw.js');
  } catch (e) {
    console.error(e);
    return null;
  }
}

async function current() {
  if (!pushSupported) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

export const isPushOn = async () => pushSupported && Notification.permission === 'granted' && !!(await current());

/** 'denied' 오류: 사용자가 알림을 막아 둠 */
export async function enablePush() {
  // 아이폰은 누른 직후에 물어야 하므로 가장 먼저
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('denied');
  await registerSW();
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes() }));
  const { keys } = sub.toJSON();
  const { error } = await supabase.rpc('save_push', { p_endpoint: sub.endpoint, p_p256dh: keys!.p256dh, p_auth: keys!.auth });
  if (error) {
    await sub.unsubscribe();
    throw new Error(error.message);
  }
}

export async function disablePush() {
  const sub = await current();
  if (!sub) return;
  await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}

/** 이미 허락한 기기는 로그인할 때마다 구독을 다시 저장 (다른 계정이 쓰던 기기 대비) */
export async function refreshPush() {
  if (pushSupported && Notification.permission === 'granted') await enablePush().catch(console.error);
}
