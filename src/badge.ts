// 안 읽은 알림·대화 수를 앱 아이콘에 표시
type BadgeNavigator = Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

export async function setBadge(n: number) {
  try {
    // public/sw.js 가 이 값에 이어서 센다
    if ('caches' in window) await (await caches.open('badge')).put('/__badge', new Response(String(n)));
    const nav = navigator as BadgeNavigator;
    await (n > 0 ? nav.setAppBadge?.(n) : nav.clearAppBadge?.());
  } catch (e) {
    console.error(e); // 표시를 못 해도 앱은 그대로 쓴다
  }
  document.title = n > 0 ? `(${n}) ITC CONNECT` : 'ITC CONNECT';
}
