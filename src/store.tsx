import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from './supabase';
import type { Profile, RoomRow } from './types';
import { setBadge } from './badge';

interface Store {
  me: Profile;
  setMe: (p: Profile) => void;
  people: Profile[];
  person: (id: string | null | undefined) => Profile | undefined;
  rooms: RoomRow[];
  roomsReady: boolean;
  reloadRooms: () => Promise<void>;
  unreadNoti: number;
  reloadUnread: () => Promise<void>;
  /** 지금 보고 있는 방 (그 방 새 메시지는 안 읽음으로 세지 않음) */
  activeRoom: React.MutableRefObject<string | null>;
  toast: (text: string) => void;
  toastText: string | null;
}

const Ctx = createContext<Store | null>(null);

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('StoreProvider 밖');
  return s;
}

export function StoreProvider({ me, setMe, children }: { me: Profile; setMe: (p: Profile) => void; children: ReactNode }) {
  const [people, setPeople] = useState<Profile[]>([]);
  const [rooms, setRooms] = useState<RoomRow[]>([]);
  const [roomsReady, setRoomsReady] = useState(false);
  const [unreadNoti, setUnreadNoti] = useState(0);
  const [toastText, setToastText] = useState<string | null>(null);
  const activeRoom = useRef<string | null>(null);
  const toastTimer = useRef<number>();

  const loadPeople = useCallback(async () => {
    const { data } = await supabase.from('profiles').select('*').order('name');
    setPeople((data as Profile[]) ?? []);
  }, []);

  const reloadRooms = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_rooms');
    if (!error) setRooms((data as RoomRow[]) ?? []);
    setRoomsReady(true);
  }, []);

  const reloadUnread = useCallback(async () => {
    const { count } = await supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', me.id)
      .is('read_at', null);
    setUnreadNoti(count ?? 0);
  }, [me.id]);

  useEffect(() => {
    loadPeople();
    reloadRooms();
    reloadUnread();
  }, [loadPeople, reloadRooms, reloadUnread]);

  // 실시간: 내 방 목록·메시지·알림·사람
  useEffect(() => {
    let t: number | undefined;
    const soon = () => {
      clearTimeout(t);
      t = window.setTimeout(reloadRooms, 250);
    };
    const ch = supabase
      .channel('store-' + me.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'room_members', filter: `user_id=eq.${me.id}` }, soon)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, soon)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rooms' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${me.id}` }, () =>
        reloadUnread(),
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => loadPeople())
      .subscribe();
    // 앱으로 돌아오거나 푸시가 오면 다시 읽기
    const back = () => {
      if (document.visibilityState === 'visible') {
        reloadRooms();
        reloadUnread();
      }
    };
    const onSw = () => {
      reloadRooms();
      reloadUnread();
    };
    document.addEventListener('visibilitychange', back);
    navigator.serviceWorker?.addEventListener('message', onSw);
    return () => {
      clearTimeout(t);
      supabase.removeChannel(ch);
      document.removeEventListener('visibilitychange', back);
      navigator.serviceWorker?.removeEventListener('message', onSw);
    };
  }, [me.id, reloadRooms, reloadUnread, loadPeople]);

  // 앱 아이콘 숫자 = 안 읽은 대화(알림 끈 방 제외) + 안 읽은 알림
  const chatUnread = rooms.reduce((n, r) => n + (r.muted || r.id === activeRoom.current ? 0 : r.unread), 0);
  useEffect(() => {
    setBadge(chatUnread + unreadNoti);
  }, [chatUnread, unreadNoti]);

  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const person = useCallback((id: string | null | undefined) => (id ? byId.get(id) : undefined), [byId]);

  const toast = useCallback((text: string) => {
    setToastText(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastText(null), 2800);
  }, []);

  const value: Store = {
    me,
    setMe,
    people,
    person,
    rooms,
    roomsReady,
    reloadRooms,
    unreadNoti,
    reloadUnread,
    activeRoom,
    toast,
    toastText,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** 승인된 사람만 (관리자 화면 외에서 사람 고를 때) */
export function useApprovedPeople() {
  const { people } = useStore();
  return useMemo(() => people.filter((p) => p.status === 'approved'), [people]);
}
