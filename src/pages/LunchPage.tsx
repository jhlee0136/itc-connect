import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, errText } from '../supabase';
import { useStore } from '../store';
import type { LunchGroup } from '../types';
import { Avatar, Empty, Icon, Modal, Spinner } from '../ui';
import { clock, displayName, sameDay, shortTime } from '../util';

// 인하공업전문대학
const CENTER = { lat: 37.4485, lng: 126.6575 };
const KAKAO_KEY = import.meta.env.VITE_KAKAO_JS_KEY as string | undefined;

interface Place {
  id: string;
  place_name: string;
  address_name: string;
  road_address_name: string;
  category_name: string;
  distance: string;
  place_url: string;
  x: string;
  y: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    kakao: any;
  }
}

let sdk: Promise<any> | null = null;
function loadKakao() {
  if (!KAKAO_KEY) return Promise.reject(new Error('no key'));
  sdk ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${KAKAO_KEY}&autoload=false&libraries=services`;
    s.onload = () => window.kakao.maps.load(() => resolve(window.kakao));
    s.onerror = () => {
      sdk = null;
      reject(new Error('kakao load failed'));
    };
    document.head.appendChild(s);
  });
  return sdk;
}

type Group = LunchGroup & { lunch_members: { user_id: string }[] };

export default function LunchPage() {
  const { me, person, toast } = useStore();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [place, setPlace] = useState<Partial<Place> | null>(null);

  const load = useCallback(async () => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const { data } = await supabase
      .from('lunch_groups')
      .select('*, lunch_members(user_id)')
      .gte('meet_at', start.toISOString())
      .order('meet_at');
    setGroups((data as Group[]) ?? []);
  }, []);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('lunch')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lunch_groups' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lunch_members' }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [load]);

  const join = async (g: Group) => {
    const { error } = await supabase.rpc('join_lunch', { p_group: g.id });
    if (error) return toast(errText(error));
    load();
  };
  const leave = async (g: Group) => {
    const { error } = await supabase.from('lunch_members').delete().match({ group_id: g.id, user_id: me.id });
    if (error) return toast(errText(error));
    load();
  };

  return (
    <div className="page">
      <header className="page-head">
        <h1>점심 모임</h1>
        <button type="button" className="ghost" onClick={() => setPlace({})}>
          <Icon name="plus" size={18} /> 직접 입력
        </button>
      </header>
      <div className="lunch-wrap">
        <PlaceFinder onPick={setPlace} />
        <section className="lunch-list">
          <h3>오늘·다가오는 모임</h3>
          {!groups && <Spinner />}
          {groups?.length === 0 && (
            <Empty icon="lunch" title="아직 모임이 없어요">
              지도에서 식당을 골라 첫 모임을 열어 보세요.
            </Empty>
          )}
          <ul className="card-list">
            {groups?.map((g) => {
              const ids = g.lunch_members.map((m) => m.user_id);
              const joined = ids.includes(me.id);
              const full = ids.length >= g.max_members;
              const d = new Date(g.meet_at);
              return (
                <li key={g.id} className="card">
                  <div className="card-head">
                    <span className="grow">
                      <strong>{g.place_name}</strong>
                      <small className="muted block">
                        {sameDay(d, new Date()) ? '오늘' : shortTime(g.meet_at)} {clock(d)} · {displayName(person(g.created_by))}님이 모집
                      </small>
                    </span>
                    <span className={'tag' + (full ? '' : ' ok')}>
                      {ids.length}/{g.max_members}
                    </span>
                  </div>
                  {g.note && <p>{g.note}</p>}
                  <div className="avatars">
                    {ids.map((id) => (
                      <Avatar key={id} p={person(id)} size={26} />
                    ))}
                  </div>
                  <div className="row">
                    {g.place_url && (
                      <a href={g.place_url} target="_blank" rel="noreferrer" className="link small grow">
                        카카오맵에서 보기
                      </a>
                    )}
                    {!g.place_url && <span className="grow" />}
                    {g.created_by === me.id ? (
                      <button
                        type="button"
                        className="ghost sm"
                        onClick={async () => {
                          if (!window.confirm('이 모임을 취소할까요?')) return;
                          await supabase.from('lunch_groups').delete().eq('id', g.id);
                          load();
                        }}
                      >
                        모임 취소
                      </button>
                    ) : joined ? (
                      <button type="button" className="ghost sm" onClick={() => leave(g)}>
                        빠지기
                      </button>
                    ) : (
                      <button type="button" className="primary sm" disabled={full} onClick={() => join(g)}>
                        {full ? '마감' : '같이 먹기'}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
      {place && <GroupForm place={place} onClose={() => setPlace(null)} onDone={load} />}
    </div>
  );
}

function PlaceFinder({ onPick }: { onPick: (p: Place) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const markers = useRef<any[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Place[]>([]);

  const show = useCallback((list: Place[]) => {
    const k = window.kakao;
    markers.current.forEach((m) => m.setMap(null));
    markers.current = list.map((p) => {
      const m = new k.maps.Marker({ map: map.current, position: new k.maps.LatLng(Number(p.y), Number(p.x)), title: p.place_name });
      k.maps.event.addListener(m, 'click', () => onPick(p));
      return m;
    });
    setResults(list);
  }, [onPick]);

  const search = useCallback(
    (keyword?: string) => {
      const k = window.kakao;
      if (!k?.maps?.services) return;
      const places = new k.maps.services.Places();
      const c = map.current.getCenter();
      const opts = { location: c, radius: 1500, sort: k.maps.services.SortBy.DISTANCE };
      const done = (data: Place[], status: string) => show(status === k.maps.services.Status.OK ? data : []);
      if (keyword?.trim()) places.keywordSearch(keyword, done, opts);
      else places.categorySearch('FD6', done, opts);
    },
    [show],
  );

  useEffect(() => {
    let live = true;
    loadKakao()
      .then((k) => {
        if (!live || !box.current) return;
        map.current = new k.maps.Map(box.current, { center: new k.maps.LatLng(CENTER.lat, CENTER.lng), level: 4 });
        setState('ready');
        search();
      })
      .catch(() => live && setState('failed'));
    return () => {
      live = false;
    };
  }, [search]);

  return (
    <section className="finder">
      <form
        className="search-box"
        onSubmit={(e) => {
          e.preventDefault();
          search(q);
        }}
      >
        <Icon name="search" size={16} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="식당·메뉴 검색 (예: 국밥, 돈가스)" disabled={state !== 'ready'} />
      </form>
      <div className="map" ref={box}>
        {state === 'loading' && <Spinner />}
        {state === 'failed' && (
          <p className="muted pad">
            지도를 불러오지 못했어요. 카카오 개발자 콘솔에 이 사이트 주소가 등록돼 있는지 확인해 주세요. 위의 '직접 입력'으로 모임을 만들 수 있어요.
          </p>
        )}
      </div>
      {results.length > 0 && (
        <ul className="place-list">
          {results.slice(0, 15).map((p) => (
            <li key={p.id}>
              <button type="button" className="place-row" onClick={() => onPick(p)}>
                <span className="grow min0">
                  <strong className="ellipsis">{p.place_name}</strong>
                  <small className="muted ellipsis block">{p.category_name.split(' > ').slice(-1)[0]} · {p.road_address_name || p.address_name}</small>
                </span>
                <small className="muted">{p.distance ? `${p.distance}m` : ''}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function GroupForm({ place, onClose, onDone }: { place: Partial<Place>; onClose: () => void; onDone: () => void }) {
  const { me } = useStore();
  const [name, setName] = useState(place.place_name ?? '');
  const [time, setTime] = useState('12:00');
  const [max, setMax] = useState(4);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal
      title="점심 모임 열기"
      onClose={onClose}
      footer={
        <>
          {err && <p className="error grow">{err}</p>}
          <button type="button" className="ghost" onClick={onClose}>
            취소
          </button>
          <button
            type="button"
            className="primary"
            disabled={!name.trim()}
            onClick={async () => {
              const [h, m] = time.split(':').map(Number);
              const at = new Date();
              at.setHours(h, m, 0, 0);
              if (at.getTime() < Date.now()) return setErr('이미 지난 시각이에요.');
              const { error } = await supabase.from('lunch_groups').insert({
                created_by: me.id,
                place_name: name.trim(),
                place_id: place.id ?? null,
                place_address: place.road_address_name || place.address_name || null,
                place_url: place.place_url ?? null,
                note: note.trim(),
                meet_at: at.toISOString(),
                max_members: max,
              });
              if (error) return setErr(errText(error));
              onDone();
              onClose();
            }}
          >
            모집 시작
          </button>
        </>
      }
    >
      <label className="field">
        <span>식당</span>
        <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} readOnly={!!place.id} autoFocus={!place.id} />
      </label>
      {place.road_address_name && <p className="muted small">{place.road_address_name}</p>}
      <div className="grid2">
        <label className="field">
          <span>오늘 몇 시에</span>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <label className="field">
          <span>인원 (나 포함)</span>
          <input type="number" min={2} max={20} value={max} onChange={(e) => setMax(Math.max(2, Math.min(20, Number(e.target.value) || 2)))} />
        </label>
      </div>
      <label className="field">
        <span>한마디 (선택)</span>
        <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="예: 정문에서 만나요" />
      </label>
    </Modal>
  );
}
