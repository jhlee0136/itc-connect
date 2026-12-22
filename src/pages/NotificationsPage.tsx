import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { useStore } from '../store';
import { go } from '../router';
import type { Noti } from '../types';
import { Avatar, Empty, Icon, Spinner } from '../ui';
import { plainText, shortTime } from '../util';
import PushSetting from '../components/PushSetting';

const ICON: Record<string, string> = {
  mention: 'chat',
  reply: 'reply',
  room_invite: 'people',
  notice: 'megaphone',
  poll: 'poll',
  task_assigned: 'task',
  task_review: 'task',
  task_done: 'check',
  task_returned: 'task',
  task_comment: 'chat',
  task_file: 'file',
  task_due: 'clock',
  task_due_changed: 'clock',
  task_weekly: 'list',
  event: 'calendar',
  event_soon: 'calendar',
  lunch_join: 'lunch',
  lunch_new: 'lunch',
  lunch_invite: 'lunch',
  lunch_soon: 'lunch',
  lunch_place: 'lunch',
  signup: 'shield',
  approved: 'check',
};

type Filter = 'all' | 'unread' | 'mention' | 'task';

export default function NotificationsPage() {
  const { me, person, reloadUnread } = useStore();
  const [list, setList] = useState<Noti[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');

  const load = useCallback(async () => {
    const { data } = await supabase.from('notifications').select('*').eq('user_id', me.id).order('created_at', { ascending: false }).limit(200);
    setList((data as Noti[]) ?? []);
  }, [me.id]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('noti-page')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${me.id}` }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [load, me.id]);

  const open = async (n: Noti) => {
    if (!n.read_at) {
      await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', n.id);
      reloadUnread();
    }
    if (n.link) go(n.link);
  };

  const readAll = async () => {
    await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', me.id).is('read_at', null);
    await load();
    reloadUnread();
  };

  const shown = (list ?? []).filter((n) =>
    filter === 'unread' ? !n.read_at : filter === 'mention' ? n.type === 'mention' || n.type === 'reply' : filter === 'task' ? n.type.startsWith('task') : true,
  );

  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>알림</h1>
      </header>
      <PushSetting compact />
      {/* 탭과 '모두 읽음'을 한 줄에 — 같은 폭 안에서 양끝 정렬 */}
      <div className="noti-bar">
      <div className="seg noti-tabs" role="tablist">
        {(
          [
            ['all', '전체'],
            ['unread', '안 읽음'],
            ['mention', '멘션·답장'],
            ['task', '업무'],
          ] as [Filter, string][]
        ).map(([f, label]) => (
          <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
            {label}
          </button>
        ))}
      </div>
        <button type="button" className="ghost sm" onClick={readAll} disabled={!list?.some((n) => !n.read_at)}>
          <Icon name="check" size={15} /> 모두 읽음
        </button>
      </div>
      {!list && <Spinner />}
      {list && shown.length === 0 && (
        <div className="noti-empty">
          <Empty icon="bell" title={filter === 'unread' ? '안 읽은 알림이 없어요' : filter === 'mention' ? '멘션·답장 알림이 없어요' : filter === 'task' ? '업무 알림이 없어요' : '알림이 없어요'}>
            멘션, 답장, 업무 요청이 오면 여기에 모여요.
          </Empty>
        </div>
      )}
      <ul className="noti-list">
        {shown.map((n) => {
          const actor = person(n.actor_id);
          return (
            <li key={n.id}>
              <button type="button" className={'noti' + (n.read_at ? '' : ' unread')} onClick={() => open(n)}>
                {actor ? (
                  <Avatar p={actor} size={36} />
                ) : (
                  <span className="noti-icon">
                    <Icon name={ICON[n.type] ?? 'bell'} size={18} />
                  </span>
                )}
                <span className="grow min0">
                  <strong>{n.title}</strong>
                  {n.body && <span className="noti-body">{plainText(n.body)}</span>}
                  <time className="muted small">{shortTime(n.created_at)}</time>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
