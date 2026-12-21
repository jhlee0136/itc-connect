import { useState } from 'react';
import { supabase, errText } from '../supabase';
import { useStore } from '../store';
import { signOut } from '../auth';
import type { Profile } from '../types';
import { Avatar, Icon } from '../ui';
import PushSetting from '../components/PushSetting';
import InstallHint from '../components/InstallHint';
import { useDepartments } from '../components/TaskWatchers';
import AwaySetting from '../components/AwaySetting';

export default function MePage() {
  const { me, setMe, toast } = useStore();
  const depts = useDepartments();
  const [f, setF] = useState({ name: me.name, department: me.department ?? '', title: me.title ?? '', phone_ext: me.phone_ext ?? '' });
  const [busy, setBusy] = useState(false);
  const changed = f.name !== me.name || f.department !== (me.department ?? '') || f.title !== (me.title ?? '') || f.phone_ext !== (me.phone_ext ?? '');

  const save = async () => {
    setBusy(true);
    const patch = { name: f.name.trim(), department: f.department.trim() || null, title: f.title.trim() || null, phone_ext: f.phone_ext.trim() || null };
    const { data, error } = await supabase.from('profiles').update(patch).eq('id', me.id).select().single();
    setBusy(false);
    if (error) return toast(errText(error));
    setMe(data as Profile);
    toast('저장했어요.');
  };

  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>내 정보</h1>
      </header>
      <section className="me-card">
        <Avatar p={me} size={64} />
        <div>
          <strong>{me.name}</strong>
          <small className="muted block">{me.email}</small>
          {me.role === 'admin' && (
            <a href="#/admin" className="tag">
              관리자
            </a>
          )}
        </div>
      </section>

      <section className="settings-block">
        <p className="field-label">프로필 (동료에게 보여요)</p>
        <label className="field">
          <span>이름</span>
          <input value={f.name} maxLength={40} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </label>
        <div className="grid2">
          <label className="field">
            <span>부서</span>
            <input list="my-dept-options" value={f.department} maxLength={40} onChange={(e) => setF({ ...f, department: e.target.value })} placeholder="예: 교무처" />
            <datalist id="my-dept-options">
              {depts.map((d) => (
                <option key={d.name} value={d.name} />
              ))}
            </datalist>
          </label>
          <label className="field">
            <span>직책</span>
            <input value={f.title} maxLength={40} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="예: 주무관" />
          </label>
        </div>
        <small className="muted field-note">부서명이 같은 사람끼리 업무 '부서 참조'로 묶여요. 목록에서 고르면 정확해요.</small>
        <label className="field">
          <span>내선번호</span>
          <input value={f.phone_ext} maxLength={20} onChange={(e) => setF({ ...f, phone_ext: e.target.value })} inputMode="tel" />
        </label>
        <button type="button" className="primary" disabled={!changed || busy || !f.name.trim()} onClick={save}>
          저장
        </button>
      </section>

      <section className="settings-block">
        <p className="field-label">부재·휴가</p>
        <AwaySetting />
      </section>

      <section className="settings-block">
        <p className="field-label">알림</p>
        <PushSetting />
        <label className="check-row">
          <input
            type="checkbox"
            checked={!!me.quiet_after_hours}
            onChange={async () => {
              // 클릭 전 값을 기준으로 뒤집고 바로 화면에 반영, 저장 결과로 다시 맞춘다
              const prev = me;
              const next = !me.quiet_after_hours;
              setMe({ ...me, quiet_after_hours: next });
              const { data, error } = await supabase.from('profiles').update({ quiet_after_hours: next }).eq('id', me.id).select().single();
              if (error) {
                setMe(prev);
                return toast(errText(error));
              }
              const saved = (data as Profile).quiet_after_hours;
              setMe(data as Profile);
              toast(saved ? '업무 시간(08~19시) 밖에는 대화 알림을 받지 않아요.' : '업무 시간 밖에도 대화 알림을 받아요.');
            }}
          />
          <span>
            업무 시간 외 대화 알림 끄기
            <small className="muted">
              지금: <b>{me.quiet_after_hours ? '08:00~19:00 밖에는 대화·멘션·답장 푸시를 받지 않음' : '시간과 상관없이 대화 푸시를 받음'}</b>. 메시지와 알림함 기록은 그대로 남아요.
            </small>
          </span>
        </label>
      </section>

      <section className="settings-block">
        <p className="field-label">앱으로 설치</p>
        <InstallHint always />
      </section>

      {me.role === 'admin' && (
        <a href="#/admin" className="settings-link">
          <Icon name="shield" /> 사용자 승인·관리 <Icon name="back" className="flip push" size={16} />
        </a>
      )}

      <button type="button" className="ghost logout" onClick={signOut}>
        <Icon name="logout" size={18} /> 로그아웃
      </button>
    </div>
  );
}
