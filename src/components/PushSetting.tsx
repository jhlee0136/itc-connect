import { useEffect, useState } from 'react';
import { disablePush, enablePush, isIOS, isPushOn, isStandalone, pushSupported } from '../push';
import { useStore } from '../store';
import { Icon } from '../ui';

/** 이 기기에서 푸시 알림 받기 */
export default function PushSetting({ compact }: { compact?: boolean }) {
  const { toast } = useStore();
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    isPushOn().then(setOn);
  }, []);

  if (!pushSupported) {
    if (compact && !isIOS) return null;
    return (
      <div className="push-box">
        <Icon name="bell" />
        <p className="grow">
          {isIOS && !isStandalone()
            ? '아이폰은 Safari 공유 버튼 → "홈 화면에 추가"로 설치한 앱에서 알림을 받을 수 있어요.'
            : '이 브라우저는 푸시 알림을 지원하지 않아요.'}
        </p>
      </div>
    );
  }
  if (compact && on !== false) return null;

  const denied = Notification.permission === 'denied';
  return (
    <div className="push-box">
      <Icon name={on ? 'bell' : 'bellOff'} />
      <p className="grow">
        {on
          ? '이 기기에서 푸시 알림을 받고 있어요.'
          : denied
            ? '알림이 차단돼 있어요. 브라우저 주소창 왼쪽 자물쇠 → 알림 → 허용으로 바꿔 주세요.'
            : '이 기기에서 새 메시지·업무 알림을 받으려면 알림을 켜 주세요.'}
      </p>
      {!denied && (
        <button
          type="button"
          className={on ? 'ghost sm' : 'primary sm'}
          disabled={busy || on === null}
          onClick={async () => {
            setBusy(true);
            try {
              if (on) {
                await disablePush();
                setOn(false);
              } else {
                await enablePush();
                setOn(true);
                toast('알림을 켰어요.');
              }
            } catch (e) {
              toast((e as Error).message === 'denied' ? '알림이 허용되지 않았어요.' : '알림을 켜지 못했어요.');
            } finally {
              setBusy(false);
            }
          }}
        >
          {on ? '끄기' : '알림 켜기'}
        </button>
      )}
    </div>
  );
}
