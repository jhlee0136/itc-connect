import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { registerSW } from './push';
import { listenOpenFromPush } from './router';
import { takeLoginError } from './auth';
import './styles.css';

takeLoginError(); // 로그인 실패 사유를 주소가 정리되기 전에 먼저 읽어 둔다
registerSW();
listenOpenFromPush();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
