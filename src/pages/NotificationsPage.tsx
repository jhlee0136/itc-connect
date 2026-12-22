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
/** 이 날수보다 오래되고 읽은 알림을 '오래된 알림'으로 본다 */
const OLD_DAYS = 7;
const isOld = (n: Noti) => !!n.read_at && Date.now() - new Date(n.created_at).getTime() > OLD_DAYS * 864e5;

export default function NotificationsPage() {
  const { me, person, reloadUnread, toast } = useStore();
  const [list, setList] = useState<Noti[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [showHidden, setShowHidden] = useState(false);
  const [hidden, setHidden] = useState<Noti[]>([]);
  const [hiddenCount, setHiddenCount] = useState(0);

  const load = useCallback(async () => {
    const [vis, cnt] = await Promise.all([
      supabase.from('notifications').select('*').eq('user_id', me.id).is('hidden_at', null).order('created_at', { ascending: false }).limit(200),
      supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', me.id).not('hidden_at', 'is', null),
    ]);
    if (vis.error) {
      // 숨김 칸(hidden_at)이 아직 DB에 없으면 예전처럼 모두 불러온다
      const { data } = await supabase.from('notifications').select('*').eq('user_id', me.id).order('created_at', { ascending: false }).limit(200);
      setList((data as Noti[]) ?? []);
      setHiddenCount(0);
      return;
    }
    setList((vis.data as Noti[]) ?? []);
    setHiddenCount(cnt.count ?? 0);
  }, [me.id]);

  const loadHidden = useCallback(async () => {
    const { data } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', me.id)
      .not('hidden_at', 'is', null)
      .order('created_at', { ascending: false })
      .limit(100);
    setHidden((data as Noti[]) ?? []);
  }, [me.id]);
  useEffect(() => {
    if (showHidden) loadHidden();
  }, [showHidden, loadHidden, hiddenCount]);

  // 숨기면 읽은 것으로도 처리 (안 읽음 숫자에 남지 않게)
  const hide = async (ids: number[]) => {
    if (!ids.length) return;
    const now = new Date().toISOString();
    setList((l) => l?.filter((n) => !ids.includes(n.id)) ?? l);
    const { error } = await supabase.from('notifications').update({ hidden_at: now }).in('id', ids).eq('user_id', me.id);
    if (error) {
      toast('숨기지 못했어요.');
      return load();
    }
    await supabase.from('notifications').update({ read_at: now }).in('id', ids).eq('user_id', me.id).is('read_at', null);
    await load();
    reloadUnread();
  };
  // 완전히 지우기 (되돌릴 수 없음)
  const remove = async (ids: number[]) => {
    if (!ids.length) return;
    setList((l) => l?.filter((n) => !ids.includes(n.id)) ?? l);
    setHidden((h) => h.filter((n) => !ids.includes(n.id)));
    const { error } = await supabase.from('notifications').delete().in('id', ids).eq('user_id', me.id);
    if (error) toast('지우지 못했어요.');
    else toast(ids.length > 1 ? `알림 ${ids.length}개를 지웠어요.` : '알림을 지웠어요.');
    await load();
    reloadUnread();
  };
  const unhide = async (n: Noti) => {
    setHidden((h) => h.filter((x) => x.id !== n.id));
    await supabase.from('notifications').update({ hidden_at: null }).eq('id', n.id).eq('user_id', me.id);
    load();
  };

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

  const oldOnes = (list ?? []).filter(isOld);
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
      {oldOnes.length > 0 && (
        <div className="noti-old">
          <Icon name="clock" size={15} />
          <span className="grow">
            {OLD_DAYS}일 지난 읽은 알림 <b>{oldOnes.length}</b>개
          </span>
          <button type="button" className="ghost sm" onClick={() => hide(oldOnes.map((n) => n.id))}>
            오래된 알림 숨기기
          </button>
        </div>
      )}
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
            <li key={n.id} className="noti-li">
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
              <span className="noti-acts">
                <button type="button" className="icon-btn sm" aria-label="이 알림 숨기기" title="숨기기" onClick={() => hide([n.id])}>
                  <Icon name="eye-off" size={14} />
                </button>
                <button type="button" className="icon-btn sm danger-ic" aria-label="이 알림 지우기" title="지우기" onClick={() => remove([n.id])}>
                  <Icon name="trash" size={14} />
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      {hiddenCount > 0 && (
        <div className="noti-hidden">
          <button type="button" className="link small" onClick={() => setShowHidden((v) => !v)} aria-expanded={showHidden}>
            {showHidden ? '숨긴 알림 접기' : `숨긴 알림 ${hiddenCount}개 보기`}
          </button>
          {showHidden && hidden.length > 0 && (
            <div className="hidden-tools">
              <button
                type="button"
                className="ghost sm danger-text"
                onClick={() => {
                  if (window.confirm(`숨긴 알림 ${hidden.length}개를 모두 지울까요? 지운 알림은 되돌릴 수 없어요.`)) remove(hidden.map((n) => n.id));
                }}
              >
                <Icon name="trash" size={14} /> 숨긴 알림 모두 지우기
              </button>
            </div>
          )}
          {showHidden && (
            <ul className="noti-list hidden-list">
              {hidden.map((n) => (
                <li key={n.id} className="noti-li">
                  <div className="noti hidden">
                    <span className="noti-icon">
                      <Icon name={ICON[n.type] ?? 'bell'} size={18} />
                    </span>
                    <span className="grow min0">
                      <strong>{n.title}</strong>
                      {n.body && <span className="noti-body">{plainText(n.body)}</span>}
                      <time className="muted small">{shortTime(n.created_at)}</time>
                    </span>
                    <span className="hidden-acts">
                      <button type="button" className="ghost sm" onClick={() => unhide(n)}>
                        다시 보이기
                      </button>
                      <button type="button" className="icon-btn sm danger-ic" aria-label="이 알림 지우기" title="지우기" onClick={() => remove([n.id])}>
                        <Icon name="trash" size={14} />
                      </button>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
