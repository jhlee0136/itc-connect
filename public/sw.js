// 푸시 알림과 앱 아이콘 숫자만 맡는다 (오프라인 저장은 하지 않는다)
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// 앱이 열려 있을 때 실제 개수를 적어 두고(src/badge.ts), 닫혀 있을 때는 여기서 하나씩 더한다
async function addBadge() {
  const cache = await caches.open('badge');
  const old = await cache.match('/__badge');
  const n = (old ? Number(await old.text()) || 0 : 0) + 1;
  await cache.put('/__badge', new Response(String(n)));
  await self.navigator.setAppBadge?.(n);
}

self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data.json();
  } catch {
    // 내용이 없어도 알림은 보여야 한다
  }
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      // 지금 보고 있는 화면이 그 대화방이면 알림을 띄우지 않는다
      const watching = list.some((c) => c.visibilityState === 'visible' && d.link && c.url.endsWith(d.link));
      list.forEach((c) => c.postMessage({ type: 'push', link: d.link }));
      if (watching) return;
      return Promise.all([
        self.registration.showNotification(d.title || 'ITC CONNECT', {
          body: d.body || '새 소식이 있어요.',
          icon: 'icon-192.png',
          badge: 'favicon.png',
          tag: d.link || undefined,
          renotify: !!d.link,
          data: { link: d.link || '#/' },
        }),
        addBadge().catch(() => {}),
      ]);
    }),
  );
});

// 알림을 누르면 열려 있는 앱을 그 화면으로, 없으면 새로 연다
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const link = e.notification.data?.link || '#/';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const c = list[0];
      if (c) {
        c.postMessage({ type: 'open', link });
        return c.focus();
      }
      return self.clients.openWindow('./' + link);
    }),
  );
});
