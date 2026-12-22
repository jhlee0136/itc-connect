import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { registerSW } from './push';
import { listenOpenFromPush } from './router';
import { takeLoginError } from './auth';
import { applyDisplay } from './display';
import './styles.css';

applyDisplay(); // 화면 설정(움직임·투명도·대비)을 첫 그림 전에 적용
takeLoginError(); // 로그인 실패 사유를 주소가 정리되기 전에 먼저 읽어 둔다
registerSW();
listenOpenFromPush();
// iPhone Safari는 터치 리스너가 있어야 손가락을 댄 순간 :active(누름 반응)를 보여 준다
document.addEventListener('touchstart', () => {}, { passive: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
