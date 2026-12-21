import { useMemo, useState } from 'react';
import { supabase, errText } from '../supabase';
import { useStore } from '../store';
import type { Profile, Status } from '../types';
import { Avatar, Empty, Icon } from '../ui';
import { displayName, shortTime } from '../util';

const STATUS_LABEL: Record<Status, string> = { pending: '승인 대기', approved: '사용 중', rejected: '거절됨', suspended: '사용 중지' };

export default function AdminPage() {
  const { me, people, toast } = useStore();
  const [tab, setTab] = useState<Status>('pending');
  const [q, setQ] = useState('');

  const counts = useMemo(() => {
    const c: Record<Status, number> = { pending: 0, approved: 0, rejected: 0, suspended: 0 };
    people.forEach((p) => c[p.status]++);
    return c;
  }, [people]);

  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return people
      .filter((p) => p.status === tab)
      .filter((p) => !k || [p.name, p.email, p.department].some((v) => v?.toLowerCase().includes(k)))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [people, tab, q]);

  const setStatus = async (p: Profile, s: Status) => {
    if (s !== 'approved' && !window.confirm(`${displayName(p)}님을 '${STATUS_LABEL[s]}' 상태로 바꿀까요? 바로 앱을 쓸 수 없게 돼요.`)) return;
    const { error } = await supabase.rpc('set_member_status', { p_user: p.id, p_status: s });
    if (error) return toast(errText(error));
    toast(`${displayName(p)}님: ${STATUS_LABEL[s]}`);
  };
  const setRole = async (p: Profile, r: 'member' | 'admin') => {
    if (!window.confirm(r === 'admin' ? `${displayName(p)}님을 관리자로 지정할까요? 사용자 승인 권한이 생겨요.` : `${displayName(p)}님의 관리자 권한을 뺄까요?`)) return;
    const { error } = await supabase.rpc('set_member_role', { p_user: p.id, p_role: r });
    if (error) return toast(errText(error));
  };

  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>사용자 관리</h1>
      </header>
      <p className="muted">Google 계정으로 처음 로그인한 사람은 '승인 대기'에 나타나요. 승인하면 바로 앱을 쓸 수 있고 본인에게 알림이 가요.</p>
      <div className="seg" role="tablist">
        {(Object.keys(STATUS_LABEL) as Status[]).map((s) => (
          <button key={s} type="button" role="tab" aria-selected={tab === s} className={tab === s ? 'on' : ''} onClick={() => setTab(s)}>
            {STATUS_LABEL[s]} {counts[s] > 0 && <b className={s === 'pending' ? 'count' : 'muted'}>{counts[s]}</b>}
          </button>
        ))}
      </div>
      <label className="search-box">
        <Icon name="search" size={16} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름, 이메일, 부서" />
      </label>
      {list.length === 0 && <Empty icon="people" title={tab === 'pending' ? '승인을 기다리는 사람이 없어요' : '해당하는 사람이 없어요'} />}
      <ul className="plain-list">
        {list.map((p) => (
          <li key={p.id} className="person-row admin-row">
            <Avatar p={p} size={40} />
            <span className="grow min0">
              <strong>{displayName(p)}</strong> {p.role === 'admin' && <small className="tag">관리자</small>}
              <small className="muted block ellipsis">{p.email}</small>
              <small className="muted block">
                {[p.department, p.title].filter(Boolean).join(' · ')} {p.department || p.title ? '· ' : ''}가입 {shortTime(p.created_at)}
              </small>
            </span>
            {p.id === me.id ? (
              <small className="muted">나</small>
            ) : (
              <span className="row wrap end">
                {p.status !== 'approved' && (
                  <button type="button" className="primary sm" onClick={() => setStatus(p, 'approved')}>
                    승인
                  </button>
                )}
                {p.status === 'pending' && (
                  <button type="button" className="ghost sm" onClick={() => setStatus(p, 'rejected')}>
                    거절
                  </button>
                )}
                {p.status === 'approved' && (
                  <>
                    <button type="button" className="ghost sm" onClick={() => setRole(p, p.role === 'admin' ? 'member' : 'admin')}>
                      {p.role === 'admin' ? '관리자 해제' : '관리자 지정'}
                    </button>
                    <button type="button" className="danger-btn sm" onClick={() => setStatus(p, 'suspended')}>
                      사용 중지
                    </button>
                  </>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
