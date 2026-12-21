import { useEffect, useState } from 'react';

// 해시 주소: #/room/<id>/thread/<id> 처럼 쓴다 (GitHub Pages 에서 새로고침해도 깨지지 않게)
export function useRoute() {
  const read = () => window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const [parts, setParts] = useState(read);
  useEffect(() => {
    const f = () => setParts(read());
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return parts;
}

export function go(path: string) {
  const h = path.startsWith('#') ? path : '#/' + path.replace(/^\//, '');
  if (window.location.hash !== h) window.location.hash = h;
}

/** 서비스 워커가 알림 클릭을 알려 주면 그 화면으로 */
export function listenOpenFromPush() {
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.type === 'open' && typeof e.data.link === 'string') go(e.data.link);
  });
}
