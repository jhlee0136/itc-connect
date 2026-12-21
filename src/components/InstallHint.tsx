import { useEffect, useState } from 'react';
import { isIOS, isStandalone } from '../push';

// 안드로이드·PC Chrome/Edge 는 설치 창을 띄울 기회를 이벤트로 알려 준다 (앱을 열 때 한 번이라 미리 받아 둔다)
type InstallEvent = Event & { prompt: () => Promise<void> };
let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferred = e as InstallEvent;
  listeners.forEach((f) => f());
});

const HIDDEN = 'itc.installHint';
const phone = isIOS || /Android/i.test(navigator.userAgent);
// 카카오톡·네이버 등 앱 안 브라우저에서는 설치·로그인이 안 된다
export const inApp = /KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent);

/** 홈 화면·바탕화면에 추가 안내. always: 닫은 뒤에도 보이는 곳(내 정보)에서 */
export default function InstallHint({ always }: { always?: boolean }) {
  const [hidden, setHidden] = useState(() => !always && localStorage.getItem(HIDDEN) === 'off');
  const [steps, setSteps] = useState(false);
  const [, refresh] = useState(0);

  useEffect(() => {
    const f = () => refresh((n) => n + 1);
    listeners.add(f);
    return () => {
      listeners.delete(f);
    };
  }, []);

  if (inApp)
    return (
      <div className="install warn">
        <p>이 화면은 앱 안 브라우저예요. 오른쪽 위 메뉴에서 "다른 브라우저로 열기"를 눌러 Chrome·Safari 에서 열어 주세요.</p>
      </div>
    );
  if (hidden || isStandalone() || (!phone && !deferred && !always)) return null;

  const add = async () => {
    if (!deferred) return setSteps(true);
    await deferred.prompt();
    deferred = null;
    refresh((n) => n + 1);
  };

  return (
    <div className="install">
      <p>{phone ? '홈 화면에 추가하면 앱처럼 열고 알림도 받을 수 있어요.' : '바탕화면에 설치하면 앱처럼 따로 열 수 있어요.'}</p>
      <div className="row">
        <button type="button" className="ghost sm" onClick={add}>
          {phone ? '홈 화면에 추가' : '앱으로 설치'}
        </button>
        {!always && (
          <button
            type="button"
            className="link"
            onClick={() => {
              localStorage.setItem(HIDDEN, 'off');
              setHidden(true);
            }}
          >
            닫기
          </button>
        )}
      </div>
      {steps && (
        <ol>
          {isIOS ? (
            <>
              <li>Safari 아래의 공유 버튼(네모에서 화살표가 나온 모양)을 누르세요.</li>
              <li>목록에서 "홈 화면에 추가"를 고르세요.</li>
              <li>아이폰은 홈 화면에 추가한 앱에서만 알림이 와요.</li>
            </>
          ) : phone ? (
            <>
              <li>브라우저 오른쪽 위 메뉴(⋮)를 누르세요.</li>
              <li>"홈 화면에 추가" 또는 "앱 설치"를 고르세요.</li>
            </>
          ) : (
            <>
              <li>Chrome·Edge 주소창 오른쪽의 설치 아이콘(모니터에 화살표)을 누르세요.</li>
              <li>보이지 않으면 메뉴(⋮) → "앱" 또는 "저장 및 공유" → "ITC CONNECT 설치"를 고르세요.</li>
            </>
          )}
        </ol>
      )}
    </div>
  );
}
