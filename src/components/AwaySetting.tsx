import { useState } from 'react';
import { supabase, errText } from '../supabase';
import { useStore } from '../store';
import type { AwayKind, Profile } from '../types';
import { Icon } from '../ui';
import { AWAY_ICON, AWAY_LABEL, awayOf, awayPeriod, awayUpcoming, seoulDate } from '../util';

const PERIOD_KINDS: AwayKind[] = ['vacation', 'trip', 'out', 'training', 'remote', 'sick'];

/** 내 정보: 부재·휴가 상태 */
export default function AwaySetting() {
  const { me, setMe, toast } = useStore();
  const today = seoulDate();
  const now = awayOf(me);
  const upcoming = awayUpcoming(me);
  const hasPeriod = !!me.away_kind && me.away_kind !== 'brief';

  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<AwayKind>(hasPeriod ? me.away_kind! : 'vacation');
  const [from, setFrom] = useState(me.away_from ?? today);
  const [until, setUntil] = useState(me.away_until ?? today);
  const [note, setNote] = useState(me.away_note ?? '');
  const [busy, setBusy] = useState(false);

  const write = async (patch: Partial<Profile>, done: string) => {
    setBusy(true);
    const { data, error } = await supabase.from('profiles').update(patch).eq('id', me.id).select().single();
    setBusy(false);
    if (error) return toast(errText(error));
    setMe(data as Profile);
    toast(done);
    return true;
  };

  const brief = () =>
    me.away_kind === 'brief'
      ? write({ away_kind: null, away_from: null, away_until: null, away_note: null }, '자리에 돌아왔어요.')
      : write({ away_kind: 'brief', away_from: null, away_until: null, away_note: null }, '잠시 자리 비움으로 표시했어요.');

  const savePeriod = async () => {
    if (!from || !until) return toast('시작일과 종료일을 골라 주세요.');
    if (until < from) return toast('종료일이 시작일보다 빨라요.');
    if (until < today) return toast('이미 지난 기간이에요.');
    const ok = await write(
      { away_kind: kind, away_from: from, away_until: until, away_note: note.trim() || null },
      `${AWAY_LABEL[kind]} ${awayPeriod(from, until)}로 등록했어요.`,
    );
    if (ok) setOpen(false);
  };

  const clear = () => write({ away_kind: null, away_from: null, away_until: null, away_note: null }, '부재 상태를 지웠어요.');

  return (
    <div className="away-setting">
      <div className="away-now">
        <span className={'away-ico' + (now ? ' k-' + now.kind : upcoming ? ' upcoming' : ' working')} aria-hidden="true">
          {now ? <Icon name={now.icon} size={18} /> : upcoming ? <Icon name="calendar" size={18} /> : <span className="work-dot" />}
        </span>
        <span className="grow min0">
          <strong>{now ? now.text : '근무 중'}</strong>
          <small className="muted block">
            {upcoming ?? (now ? '다른 사람의 대화 상대·담당자 목록에 이 상태가 보여요.' : '부재나 휴가를 등록하면 동료에게 표시돼요.')}
          </small>
        </span>
        {(now || upcoming) && (
          <button type="button" className="ghost sm" disabled={busy} onClick={clear}>
            {now?.kind === 'brief' ? '돌아왔어요' : '지우기'}
          </button>
        )}
      </div>
      <div className="row wrap">
        <button type="button" className={'chip' + (me.away_kind === 'brief' ? ' on' : '')} disabled={busy} onClick={brief}>
          <Icon name={AWAY_ICON.brief} size={15} /> {me.away_kind === 'brief' ? '자리로 돌아오기' : '잠시 자리 비움'}
        </button>
        <button type="button" className={'chip' + (open ? ' on' : '')} onClick={() => setOpen(!open)}>
          <Icon name="calendar" size={15} /> 휴가·출장 등 기간 등록
        </button>
      </div>
      {open && (
        <div className="away-form">
          <div className="away-kinds" role="radiogroup" aria-label="종류">
            {PERIOD_KINDS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} className={'chip' + (kind === k ? ' on' : '')} onClick={() => setKind(k)}>
                <Icon name={AWAY_ICON[k]} size={15} /> {AWAY_LABEL[k]}
              </button>
            ))}
          </div>
          <div className="grid2">
            <label className="field">
              <span>시작일</span>
              <input
                type="date"
                value={from}
                min={today}
                onChange={(e) => {
                  setFrom(e.target.value);
                  if (until < e.target.value) setUntil(e.target.value);
                }}
              />
            </label>
            <label className="field">
              <span>종료일</span>
              <input type="date" value={until} min={from || today} onChange={(e) => setUntil(e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span>메모 (선택)</span>
            <input value={note} maxLength={60} onChange={(e) => setNote(e.target.value)} placeholder="예: 급한 일은 김OO 선생님께" />
          </label>
          <div className="row end">
            <button type="button" className="ghost sm" onClick={() => setOpen(false)}>
              취소
            </button>
            <button type="button" className="primary sm" disabled={busy} onClick={savePeriod}>
              등록
            </button>
          </div>
          <small className="muted">시작일이 되면 자동으로 표시되고, 종료일이 지나면 저절로 사라져요.</small>
        </div>
      )}
    </div>
  );
}
