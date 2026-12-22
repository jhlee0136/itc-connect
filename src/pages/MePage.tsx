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
import DisplaySetting from '../components/DisplaySetting';
import { isLeadTitle } from '../util';

export default function MePage() {
  const { me, setMe, toast } = useStore();
  const depts = useDepartments();
  const [f, setF] = useState({ name: me.name, department: me.department ?? '', phone_ext: me.phone_ext ?? '' });
  const [busy, setBusy] = useState(false);
  const changed = f.name !== me.name || f.department !== (me.department ?? '') || f.phone_ext !== (me.phone_ext ?? '');

  const save = async () => {
    setBusy(true);
    const patch = { name: f.name.trim(), department: f.department.trim() || null, phone_ext: f.phone_ext.trim() || null };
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
          <div className="field">
            <span>직책</span>
            <input value={me.title ?? '정해지지 않음'} readOnly disabled aria-describedby="title-note" />
            <small className="muted" id="title-note">
              직책은 관리자가 정해요.
            </small>
          </div>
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
        <p className="field-label">새 메시지 알림</p>
        <div className="preview-pick" role="radiogroup" aria-label="새 메시지 알림">
          {(
            [
              ['full', '보낸 사람과 내용', '누가 보냈는지와 메시지 내용 앞부분을 보여 줘요.'],
              ['sender', '보낸 사람만', '누가 보냈는지만 보여 주고 내용은 숨겨요.'],
              ['off', '띄우지 않기', '화면에 팝업을 띄우지 않아요.'],
            ] as const
          ).map(([v, label, desc]) => {
            const cur = me.message_preview ?? 'full';
            return (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={cur === v}
                className={cur === v ? 'on' : ''}
                onClick={async () => {
                  if (cur === v) return;
                  const prev = me;
                  setMe({ ...me, message_preview: v });
                  const { data, error } = await supabase.from('profiles').update({ message_preview: v }).eq('id', me.id).select().single();
                  if (error) {
                    setMe(prev);
                    return toast(errText(error));
                  }
                  setMe(data as Profile);
                }}
              >
                <strong>{label}</strong>
                <small>{desc}</small>
              </button>
            );
          })}
        </div>
        <small className="muted block preview-note">
          다른 사람이 메시지를 보내면 화면 오른쪽 위(휴대폰은 위쪽)에 잠깐 떠요. 지금 보고 있는 방과 알림을 끈 방은 띄우지 않아요. 휴대폰 푸시 알림도
          ‘보낸 사람과 내용’일 때만 내용을 보여 줘요.
        </small>
      </section>

      <section className="settings-block">
        <p className="field-label">업무 요약</p>
        <label className="check-row">
          <input
            type="checkbox"
            checked={me.weekly_summary !== false}
            onChange={async () => {
              const prev = me;
              const next = me.weekly_summary === false;
              setMe({ ...me, weekly_summary: next });
              const { data, error } = await supabase.from('profiles').update({ weekly_summary: next }).eq('id', me.id).select().single();
              if (error) {
                setMe(prev);
                return toast(errText(error));
              }
              setMe(data as Profile);
              toast(next ? '매주 월요일 아침에 업무 요약을 보내 드려요.' : '주간 업무 요약을 받지 않아요.');
            }}
          />
          <span>
            주간 업무 요약 받기
            <small className="muted">
              매주 월요일 08:30에 내가 맡은 업무(이번 주 마감·마감 지남·진행 중), 내 검토 대기, 지난주 완료 건수를 알려 줘요.
              {isLeadTitle(me.title) && ' 팀장 이상은 부서 현황도 함께 받아요.'}
            </small>
          </span>
        </label>
      </section>

      <section className="settings-block">
        <p className="field-label">화면 설정</p>
        <DisplaySetting />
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
