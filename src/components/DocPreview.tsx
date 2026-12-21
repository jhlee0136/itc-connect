import { useEffect, useRef, useState } from 'react';
import { supabase } from '../supabase';
import { Icon, Spinner } from '../ui';
import type { Bucket } from '../files';

/** 받지 않고 바로 보는 문서 창. PDF·그림·글 파일은 브라우저로, hwp·hwpx 는 내용을 읽어 그린다. */
export type PreviewKind = 'pdf' | 'image' | 'text' | 'hwp' | 'hwpx' | null;

const IMAGE = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];
const TEXT = ['txt', 'csv', 'md', 'log', 'json'];

export function previewKind(name: string): PreviewKind {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'hwp') return 'hwp';
  if (ext === 'hwpx') return 'hwpx';
  if (IMAGE.includes(ext)) return 'image';
  if (TEXT.includes(ext)) return 'text';
  return null;
}

export function DocPreview({
  path,
  name,
  bucket,
  caption,
  onDownload,
  onClose,
}: {
  path: string;
  name: string;
  bucket: Bucket;
  caption?: string;
  onDownload: () => void;
  onClose: () => void;
}) {
  const kind = previewKind(name);
  const [state, setState] = useState<{ url?: string; text?: string; error?: string; loading: boolean }>({ loading: true });
  const box = useRef<HTMLDivElement>(null);

  // Esc 는 이 창만 닫는다(뒤의 업무 창까지 닫히지 않게)
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', f, true);
    return () => window.removeEventListener('keydown', f, true);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    const urls: string[] = [];
    let cleanup: (() => void) | undefined;
    (async () => {
      try {
        if (!kind) throw new Error('unsupported');
        const { data, error } = await supabase.storage.from(bucket).download(path);
        if (error || !data) throw error ?? new Error('download failed');
        if (!alive) return;
        if (kind === 'pdf' || kind === 'image') {
          const type = kind === 'pdf' ? 'application/pdf' : data.type || 'image/' + name.split('.').pop();
          const url = URL.createObjectURL(new Blob([data], { type }));
          urls.push(url);
          setState({ url, loading: false });
        } else if (kind === 'text') {
          setState({ text: await data.text(), loading: false });
        } else {
          setState({ loading: false });
          // 그릴 자리가 화면에 생길 때까지 잠깐 기다린다(숨은 탭에서도 동작하게 타이머 사용)
          for (let i = 0; i < 50 && alive && !box.current; i++) await new Promise((r) => setTimeout(r, 20));
          const el = box.current;
          if (!alive || !el) return;
          const buf = new Uint8Array(await data.arrayBuffer());
          if (kind === 'hwp') {
            const { Viewer } = await import('hwp.js');
            if (!alive) return;
            const v = new Viewer(el, buf, { type: 'array' });
            cleanup = () => v.distory();
            fixHwpPages(el, v);
          } else {
            const made = await renderHwpx(el, buf);
            urls.push(...made);
          }
        }
      } catch (e) {
        if (alive)
          setState({
            loading: false,
            error:
              (e as Error)?.message === 'unsupported'
                ? '이 형식은 바로 볼 수 없어요. 받아서 열어 주세요.'
                : '문서를 그리지 못했어요. 받아서 한글·PDF 프로그램으로 열어 주세요.',
          });
      }
    })();
    return () => {
      alive = false;
      cleanup?.();
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [path, bucket, kind, name]);

  return (
    <div className="viewer-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="viewer" role="dialog" aria-modal="true" aria-label={name + ' 미리보기'}>
        <header className="viewer-head">
          <Icon name="file" size={18} />
          <span className="grow min0">
            <strong className="ellipsis block">{name}</strong>
            {caption && <small className="muted ellipsis block">{caption}</small>}
          </span>
          {state.url && kind === 'pdf' && (
            <button type="button" className="ghost sm" onClick={() => window.open(state.url, '_blank', 'noopener')}>
              새 창
            </button>
          )}
          <button type="button" className="ghost sm" onClick={onDownload}>
            <Icon name="download" size={14} /> 받기
          </button>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="닫기">
            <Icon name="close" />
          </button>
        </header>
        <div className={'viewer-body k-' + kind}>
          {state.loading && <Spinner />}
          {state.error && (
            <div className="viewer-msg">
              <p>{state.error}</p>
              <button type="button" className="primary" onClick={onDownload}>
                <Icon name="download" size={16} /> 받기
              </button>
            </div>
          )}
          {!state.error && kind === 'pdf' && state.url && <iframe src={state.url + '#view=FitH'} title={name} />}
          {!state.error && kind === 'image' && state.url && <img src={state.url} alt={name} />}
          {!state.error && kind === 'text' && state.text !== undefined && <pre className="viewer-text">{state.text}</pre>}
          {!state.error && (kind === 'hwp' || kind === 'hwpx') && !state.loading && <div ref={box} className={kind === 'hwpx' ? 'hwpx-doc' : 'hwp-doc'} />}
        </div>
        {(kind === 'hwp' || kind === 'hwpx') && !state.error && (
          <p className="viewer-note muted small">
            미리보기라서 글꼴·간격·쪽 나눔이 원본과 다를 수 있어요. 정확한 모양은 받아서 한글로 확인해 주세요.
          </p>
        )}
      </div>
    </div>
  );
}

// ── hwp: hwp.js 는 용지 방향(가로)을 무시하고 늘 세로 폭으로 그린다 ──────────────
// 가로 용지는 폭·높이를 바꾸고, 그래도 내용(표 등)이 넘치면 쪽 폭을 내용에 맞춰 넓힌다.
function fixHwpPages(root: HTMLElement, viewer: unknown) {
  const sections: { orientation?: number }[] =
    (viewer as { hwpDocument?: { sections?: { orientation?: number }[] } }).hwpDocument?.sections ?? [];
  const pages = Array.from(root.querySelectorAll<HTMLElement>('[data-page-number]')).filter((p) => !p.classList.contains('hwpjs-observer'));
  pages.forEach((page, i) => {
    const sec = sections[i] ?? sections[sections.length - 1];
    if (sec?.orientation === 1) {
      const { width, height } = page.style;
      if (parseFloat(width) < parseFloat(height)) {
        page.style.width = height;
        page.style.height = width;
      }
    }
    page.style.minHeight = page.style.height;
    page.style.height = 'auto';
    if (page.scrollWidth > page.clientWidth + 1) {
      // 쪽은 content-box: 폭 = 내용이 끝나는 곳 - 왼쪽 여백 (오른쪽 여백은 그대로 더해진다)
      const padL = parseFloat(getComputedStyle(page).paddingLeft) || 0;
      page.style.width = page.scrollWidth - padL + 'px';
    }
  });
}

// ── hwpx: 압축 안의 본문 XML 을 읽어 문단·표·그림만 간단히 그린다 ──────────────
async function renderHwpx(root: HTMLElement, buf: Uint8Array): Promise<string[]> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buf);
  const urls: string[] = [];
  const parse = (s: string) => new DOMParser().parseFromString(s, 'application/xml');

  // 그림: content.hpf 의 id → BinData 경로
  const images = new Map<string, string>();
  const hpf = zip.file('Contents/content.hpf');
  if (hpf) {
    const doc = parse(await hpf.async('string'));
    for (const it of Array.from(doc.getElementsByTagName('*')).filter((e) => e.localName === 'item')) {
      const id = it.getAttribute('id');
      const href = it.getAttribute('href');
      const type = it.getAttribute('media-type') ?? '';
      if (!id || !href || !type.startsWith('image/')) continue;
      const f = zip.file(href) ?? zip.file('Contents/' + href);
      if (!f) continue;
      const url = URL.createObjectURL(new Blob([await f.async('arraybuffer')], { type }));
      urls.push(url);
      images.set(id, url);
    }
  }

  const sections = Object.keys(zip.files)
    .filter((n) => /^Contents\/section\d+\.xml$/i.test(n))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  if (sections.length === 0) throw new Error('no sections');

  const kids = (el: Element, name?: string) => Array.from(el.children).filter((c) => !name || c.localName === name);

  const paragraph = (p: Element, out: HTMLElement) => {
    let line = document.createElement('p');
    let has = false;
    let emitted = false;
    const flush = () => {
      if (!has && line.childNodes.length === 0) line.innerHTML = '&nbsp;';
      out.appendChild(line);
      line = document.createElement('p');
      has = false;
    };
    for (const run of kids(p, 'run')) {
      for (const c of kids(run)) {
        if (c.localName === 't') {
          for (const n of Array.from(c.childNodes)) {
            if (n.nodeType === Node.TEXT_NODE) {
              line.appendChild(document.createTextNode(n.textContent ?? ''));
              has = true;
            } else if (n instanceof Element && n.localName === 'lineBreak') line.appendChild(document.createElement('br'));
            else if (n instanceof Element && n.localName === 'tab') line.appendChild(document.createTextNode('\u2003'));
          }
        } else if (c.localName === 'tbl') {
          if (has) flush();
          out.appendChild(table(c));
          emitted = true;
        } else if (c.localName === 'pic') {
          const ref = Array.from(c.getElementsByTagName('*')).find((e) => e.localName === 'img')?.getAttribute('binaryItemIDRef');
          const src = ref && images.get(ref);
          if (src) {
            if (has) flush();
            const img = document.createElement('img');
            img.src = src;
            img.alt = '';
            out.appendChild(img);
            emitted = true;
          }
        } else if (c.localName === 'ctrl' || c.localName === 'secPr') {
          // 머리말·쪽 설정 등은 건너뛴다
        } else {
          // 글상자 등 안의 문단
          for (const sub of Array.from(c.getElementsByTagName('*')).filter((e) => e.localName === 'subList')) {
            for (const sp of kids(sub, 'p')) paragraph(sp, out);
          }
        }
      }
    }
    // 글이 남았거나, 표·그림 없이 빈 문단이면(빈 줄) 내보낸다
    if (has || line.childNodes.length || !emitted) flush();
  };

  const table = (tbl: Element) => {
    const t = document.createElement('table');
    for (const tr of kids(tbl, 'tr')) {
      const row = t.insertRow();
      for (const tc of kids(tr, 'tc')) {
        const cell = row.insertCell();
        const span = kids(tc, 'cellSpan')[0];
        const cs = Number(span?.getAttribute('colSpan') ?? 1);
        const rs = Number(span?.getAttribute('rowSpan') ?? 1);
        if (cs > 1) cell.colSpan = cs;
        if (rs > 1) cell.rowSpan = rs;
        for (const sub of kids(tc, 'subList')) for (const sp of kids(sub, 'p')) paragraph(sp, cell);
      }
    }
    return t;
  };

  for (const s of sections) {
    const doc = parse(await zip.file(s)!.async('string'));
    const page = document.createElement('div');
    page.className = 'hwpx-page';
    for (const p of kids(doc.documentElement, 'p')) paragraph(p, page);
    root.appendChild(page);
  }
  return urls;
}
