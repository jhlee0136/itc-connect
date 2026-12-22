// 화면 설정(움직임·투명도·대비): 이 기기에만 저장한다. 'system'이면 기기 설정을 따른다.
// <html data-motion="reduce|full" data-transparency="reduce|full" data-contrast="more|normal"> 로 스타일에 알린다.

export type DisplayKey = 'motion' | 'transparency' | 'contrast';
export type DisplayValue = 'system' | 'on' | 'off';

const ATTR: Record<DisplayKey, { on: string; off: string }> = {
  motion: { on: 'reduce', off: 'full' }, // on = 움직임 줄이기
  transparency: { on: 'reduce', off: 'full' }, // on = 투명도 줄이기
  contrast: { on: 'more', off: 'normal' }, // on = 고대비
};

const MEDIA: Record<DisplayKey, string> = {
  motion: '(prefers-reduced-motion: reduce)',
  transparency: '(prefers-reduced-transparency: reduce)',
  contrast: '(prefers-contrast: more)',
};

export function getDisplay(k: DisplayKey): DisplayValue {
  const v = localStorage.getItem('display.' + k);
  return v === 'on' || v === 'off' ? v : 'system';
}

/** 기기 설정이 지금 켜져 있는지 (안내 문구용) */
export function systemHas(k: DisplayKey) {
  return window.matchMedia?.(MEDIA[k]).matches ?? false;
}

export function applyDisplay() {
  const root = document.documentElement;
  (Object.keys(ATTR) as DisplayKey[]).forEach((k) => {
    const v = getDisplay(k);
    const name = 'data-' + k;
    if (v === 'system') root.removeAttribute(name);
    else root.setAttribute(name, ATTR[k][v]);
  });
}

export function setDisplay(k: DisplayKey, v: DisplayValue) {
  if (v === 'system') localStorage.removeItem('display.' + k);
  else localStorage.setItem('display.' + k, v);
  applyDisplay();
}
