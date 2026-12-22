import { useState } from 'react';
import { getDisplay, setDisplay, systemHas, type DisplayKey, type DisplayValue } from '../display';

const ITEMS: { key: DisplayKey; label: string; desc: string; onWord: string }[] = [
  { key: 'motion', label: '움직임 줄이기', desc: '창이 올라오는 효과·버튼이 눌려 작아지는 반응을 없애고, 색 변화로만 알려요.', onWord: '줄이기' },
  { key: 'transparency', label: '투명도 줄이기', desc: '반투명한 알림 막을 불투명하게 바꿔 글자를 또렷하게 해요.', onWord: '줄이기' },
  { key: 'contrast', label: '대비 높이기', desc: '테두리와 흐린 글자를 진하게 하고, 선택된 버튼에 윤곽선을 그려요.', onWord: '높이기' },
];

/** 내 정보 → 화면 설정: 기기 설정 따르기 / 켜기 / 끄기 (이 기기에만 저장) */
export default function DisplaySetting() {
  const [vals, setVals] = useState(() => Object.fromEntries(ITEMS.map((i) => [i.key, getDisplay(i.key)])) as Record<DisplayKey, DisplayValue>);
  const pick = (k: DisplayKey, v: DisplayValue) => {
    setDisplay(k, v);
    setVals((o) => ({ ...o, [k]: v }));
  };
  return (
    <div className="display-set">
      {ITEMS.map((it) => {
        const sys = systemHas(it.key);
        const v = vals[it.key];
        return (
          <div key={it.key} className="display-row">
            <div className="display-text">
              <strong>{it.label}</strong>
              <small className="muted">{it.desc}</small>
            </div>
            <div className="seg sm display-seg" role="radiogroup" aria-label={it.label}>
              {(
                [
                  ['system', '기기 설정'],
                  ['on', it.onWord],
                  ['off', '끄기'],
                ] as [DisplayValue, string][]
              ).map(([val, text]) => (
                <button key={val} type="button" role="radio" aria-checked={v === val} className={v === val ? 'on' : ''} onClick={() => pick(it.key, val)}>
                  {text}
                </button>
              ))}
            </div>
            {v === 'system' && <small className="muted display-now">지금 기기 설정: {sys ? '켜짐' : '꺼짐'}</small>}
          </div>
        );
      })}
      <small className="muted block">이 기기(휴대폰·PC)에만 저장돼요. ‘기기 설정’은 휴대폰·PC의 손쉬운 사용(접근성) 설정을 그대로 따라요.</small>
    </div>
  );
}
