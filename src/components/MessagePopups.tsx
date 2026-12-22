import { useEffect, useRef, useState } from 'react';
import { supabase } from '../supabase';
import { useStore } from '../store';
import { go } from '../router';
import type { Message, Noti } from '../types';
import { Avatar, Icon } from '../ui';
import { displayName, plainText } from '../util';
import { roomTitle } from '../pages/ChatPage';

type Pop = {
  key: string;
  roomId: string;
  msgId: string;
  senderId: string;
  room: string;
  isGroup: boolean;
  text: string;
  n: number;
  /** 메시지가 아닌 알림(점심 30분 전 등)이면 그 내용 */
  noti?: { icon: string; title: string; body: string; link: string };
};
const STAY = 6000; // 화면에 머무는 시간
const STAY_NOTI = 15000; // 일정 알림은 조금 더 오래
/** 팝업으로도 띄우는 알림 종류 */
const NOTI_POPS: Record<string, string> = { lunch_soon: 'lunch' };
const MAX = 3; // 한 번에 보이는 개수

/** 다른 사람이 메시지를 보내면 화면 오른쪽(휴대폰은 위)에 잠깐 띄운다.
 *  내 정보 → 새 메시지 알림: 보낸 사람+내용 / 보낸 사람만 / 띄우지 않기 */
export default function MessagePopups() {
  const { me, rooms, person, activeRoom } = useStore();
  const [pops, setPops] = useState<Pop[]>([]);
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const mode = me.message_preview ?? 'full';
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const timers = useRef(new Map<string, number>());

  const close = (key: string) => {
    window.clearTimeout(timers.current.get(key));
    timers.current.delete(key);
    setPops((o) => o.filter((p) => p.key !== key));
  };
  const arm = (key: string) => {
    window.clearTimeout(timers.current.get(key));
    timers.current.set(key, window.setTimeout(() => close(key), key.startsWith('n-') ? STAY_NOTI : STAY));
  };
  const hold = (key: string) => window.clearTimeout(timers.current.get(key));

  useEffect(() => {
    const show = (m: Message, retry = true) => {
      if (modeRef.current === 'off' || m.sender_id === me.id || m.parent_id) return;
      if (document.visibilityState !== 'visible') return; // 안 보고 있으면 휴대폰 푸시가 맡는다
      if (activeRoom.current === m.room_id) return; // 지금 보고 있는 방
      const room = roomsRef.current.find((r) => r.id === m.room_id);
      if (!room) {
        // 새로 생긴 방이면 방 목록을 다시 읽은 뒤 한 번 더
        if (retry) window.setTimeout(() => show(m, false), 800);
        return;
      }
      if (room.muted) return;
      const text = m.body ? plainText(m.body) : m.file_name ? '파일: ' + m.file_name : '';
      const key = 'r-' + m.room_id;
      setPops((o) => {
        const old = o.find((p) => p.key === key);
        const next: Pop = {
          key,
          roomId: m.room_id,
          msgId: m.id,
          senderId: m.sender_id ?? '',
          room: roomTitle(room),
          isGroup: room.kind === 'group',
          text,
          n: (old?.n ?? 0) + 1,
        };
        // 같은 방은 한 장으로 합치고 맨 위로
        return [next, ...o.filter((p) => p.key !== key)].slice(0, MAX);
      });
      arm(key);
    };
    // 점심 30분 전 같은 알림: 메시지 미리보기 설정과 상관없이 띄운다
    const showNoti = (n: Noti) => {
      const icon = NOTI_POPS[n.type];
      if (!icon || n.user_id !== me.id) return;
      if (document.visibilityState !== 'visible') return;
      const key = 'n-' + n.id;
      const link = (n.link ?? '#/').replace(/^#\/?/, '');
      setPops((o) =>
        [{ key, roomId: '', msgId: '', senderId: '', room: '', isGroup: false, text: '', n: 1, noti: { icon, title: n.title, body: n.body, link } }, ...o].slice(
          0,
          MAX,
        ),
      );
      arm(key);
    };
    const ch = supabase
      .channel('popups-' + me.id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (p) => show(p.new as Message))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${me.id}` }, (p) =>
        showNoti(p.new as Noti),
      )
      .subscribe();
    const t = timers.current;
    return () => {
      supabase.removeChannel(ch);
      t.forEach((id) => window.clearTimeout(id));
    };
  }, [me.id, activeRoom]); // eslint-disable-line react-hooks/exhaustive-deps

  // 그 방에 들어가면 그 방 팝업은 치운다
  useEffect(() => {
    const id = window.setInterval(() => {
      const a = activeRoom.current;
      if (a) setPops((o) => (o.some((p) => p.roomId === a) ? o.filter((p) => p.roomId !== a) : o));
    }, 500);
    return () => window.clearInterval(id);
  }, [activeRoom]);

  if (pops.length === 0) return null;
  return (
    <div className="msg-pops" role="region" aria-label="새 메시지" aria-live="polite">
      {pops.map((p) => {
        if (p.noti) {
          const nt = p.noti;
          return (
            <div key={p.key} className="msg-pop is-noti" onMouseEnter={() => hold(p.key)} onMouseLeave={() => arm(p.key)} onFocus={() => hold(p.key)} onBlur={() => arm(p.key)}>
              <button
                type="button"
                className="msg-pop-main"
                onClick={() => {
                  close(p.key);
                  go(nt.link);
                }}
              >
                <span className="msg-pop-icon" aria-hidden="true">
                  <Icon name={nt.icon} size={18} />
                </span>
                <span className="msg-pop-text">
                  <span className="msg-pop-head">
                    <strong className="ellipsis">{nt.title}</strong>
                  </span>
                  {nt.body && <span className="msg-pop-body">{nt.body}</span>}
                </span>
              </button>
              <button type="button" className="icon-btn sm msg-pop-x" aria-label="닫기" onClick={() => close(p.key)}>
                <Icon name="close" size={14} />
              </button>
            </div>
          );
        }
        const sender = person(p.senderId);
        const who = displayName(sender);
        return (
          <div key={p.key} className="msg-pop" onMouseEnter={() => hold(p.key)} onMouseLeave={() => arm(p.key)} onFocus={() => hold(p.key)} onBlur={() => arm(p.key)}>
            <button
              type="button"
              className="msg-pop-main"
              onClick={() => {
                close(p.key);
                go(`room/${p.roomId}/m/${p.msgId}`);
              }}
            >
              <Avatar p={sender} size={36} />
              <span className="msg-pop-text">
                <span className="msg-pop-head">
                  <strong className="ellipsis">{who}</strong>
                  {p.isGroup && <small className="muted ellipsis">{p.room}</small>}
                  {p.n > 1 && <b className="count">{p.n}</b>}
                </span>
                <span className="msg-pop-body">{mode === 'full' ? p.text || '새 메시지를 보냈어요' : '새 메시지를 보냈어요'}</span>
              </span>
            </button>
            <button type="button" className="icon-btn sm msg-pop-x" aria-label="닫기" onClick={() => close(p.key)}>
              <Icon name="close" size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
