import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, errText } from '../supabase';
import { useStore } from '../store';
import type { LunchGroup, LunchScope } from '../types';
import { Avatar, Empty, Icon, Modal, PersonPicker, Spinner } from '../ui';
import { clock, displayName, sameDay } from '../util';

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

interface Candidate {
  id: string;
  place_name: string;
  place_address: string | null;
  place_url: string | null;
  category: string | null;
  created_at: string;
}
type Group = LunchGroup & {
  lunch_members: { user_id: string }[];
  lunch_candidates: Candidate[];
  lunch_votes: { user_id: string; candidate_id: string }[];
  lunch_invites: { user_id: string }[];
};

/** 모임 카드에 붙는 공개 범위 표시 */
function ScopeTag({ g }: { g: Group }) {
  if (g.scope === 'team') return <span className="lunch-scope team" title="같은 부서만 보고 참여해요">팀 · {g.department}</span>;
  if (g.scope === 'invite')
    return (
      <span className="lunch-scope invite" title="초대받은 사람만 보고 참여해요">
        <Icon name="lock" size={11} /> 초대 {g.lunch_invites.length}명
      </span>
    );
  return <span className="lunch-scope open">누구나</span>;
}

/** 공개 범위 고르기: 팀 점심(기본) / 누구나 / 초대한 사람만 */
function ScopeField({
  scope,
  setScope,
  invitees,
  setInvitees,
}: {
  scope: LunchScope;
  setScope: (s: LunchScope) => void;
  invitees: string[];
  setInvitees: (ids: string[]) => void;
}) {
  const { me, people } = useStore();
  const myDept = me.department?.trim();
  const others = people.filter((p) => p.status === 'approved' && p.id !== me.id);
  const opts: [LunchScope, string, string, string, boolean][] = [
    ['team', 'people', '팀 점심', myDept ? `${myDept}만` : '내 정보에 부서가 없어요', !myDept],
    ['open', 'megaphone', '누구나', '모든 직원이 보고 참여', false],
    ['invite', 'lock', '초대만', '고른 사람만 보고 참여', false],
  ];
  return (
    <div className="field">
      <span>누구와 먹을까요?</span>
      <div className="scope-pick three" role="radiogroup" aria-label="공개 범위">
        {opts.map(([v, icon, label, sub, off]) => (
          <button key={v} type="button" role="radio" aria-checked={scope === v} className={scope === v ? 'on' : ''} disabled={off} onClick={() => setScope(v)}>
            <Icon name={icon} size={18} />
            <strong>{label}</strong>
            <small>{sub}</small>
          </button>
        ))}
      </div>
      {scope === 'invite' && (
        <div className="invite-pick">
          <small className="muted">{invitees.length ? `${invitees.length}명 초대` : '함께할 사람을 골라 주세요.'}</small>
          <PersonPicker people={others} selected={invitees} onChange={setInvitees} />
        </div>
      )}
    </div>
  );
}

const defaultScope = (dept: string | null | undefined): LunchScope => (dept?.trim() ? 'team' : 'invite');
const lastCat = (p: Place) => p.category_name.split(' > ').slice(-1)[0];

export default function LunchPage() {
  const { me, person, toast } = useStore();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [place, setPlace] = useState<Partial<Place> | null>(null);
  const [basket, setBasket] = useState<Place[]>([]);
  const [voteOpen, setVoteOpen] = useState(false);
  const [inviteFor, setInviteFor] = useState<Group | null>(null);
  const toggleCand = (p: Place) =>
    setBasket((b) => (b.some((x) => x.id === p.id) ? b.filter((x) => x.id !== p.id) : b.length >= 6 ? (toast('후보는 6곳까지예요.'), b) : [...b, p]));

  const load = useCallback(async () => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const { data } = await supabase
      .from('lunch_groups')
      .select('*, lunch_members(user_id), lunch_candidates(*), lunch_votes(user_id, candidate_id), lunch_invites(user_id)')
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
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lunch_votes' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lunch_invites' }, load)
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
  const vote = async (g: Group, c: Candidate) => {
    const { error } = await supabase.rpc('vote_lunch', { p_group: g.id, p_candidate: c.id });
    if (error) return toast(errText(error));
    load();
  };
  const closeVote = async (g: Group) => {
    if (!window.confirm('투표를 마감하고 가장 많이 받은 곳으로 정할까요?')) return;
    const { error } = await supabase.rpc('close_lunch_vote', { p_group: g.id });
    if (error) return toast(errText(error));
    toast('장소를 정했어요. 참여한 분들께 알렸어요.');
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
        <div className="min0">
          <div className={'cand-bar' + (basket.length ? ' on' : '')}>
            <Icon name="poll" size={16} />
            {basket.length === 0 ? (
              <small className="muted">장소 투표: 아래 목록에서 '후보'를 눌러 2~6곳을 담으세요.</small>
            ) : (
              <>
                <span className="cand-chips">
                  {basket.map((p) => (
                    <button key={p.id} type="button" className="chip on" onClick={() => toggleCand(p)} title="후보에서 빼기">
                      {p.place_name} ✕
                    </button>
                  ))}
                </span>
                <button type="button" className="primary sm" disabled={basket.length < 2} onClick={() => setVoteOpen(true)}>
                  {basket.length < 2 ? '1곳 더 담기' : `장소 투표 열기 (${basket.length})`}
                </button>
              </>
            )}
          </div>
          <PlaceFinder onPick={setPlace} basket={basket} onToggle={toggleCand} />
        </div>
        <section className="lunch-list">
          <h3>오늘·다가오는 모임</h3>
          {!groups && <Spinner />}
          {groups?.length === 0 && (
            <Empty icon="lunch" title="아직 모임이 없어요">
              지도에서 식당을 골라 첫 모임을 열어 보세요. 팀 점심과 초대 모임은 함께할 수 있는 사람에게만 보여요.
            </Empty>
          )}
          <ul className="card-list">
            {groups?.map((g) => {
              const ids = g.lunch_members.map((m) => m.user_id);
              const joined = ids.includes(me.id);
              const full = g.max_members != null && ids.length >= g.max_members;
              const d = new Date(g.meet_at);
              if (g.voting)
                return (
                  <VoteCard
                    key={g.id}
                    g={g}
                    meId={me.id}
                    isAdmin={me.role === 'admin'}
                    onVote={vote}
                    onClose={closeVote}
                    onChanged={load}
                    onInvite={() => setInviteFor(g)}
                  />
                );
              return (
                <li key={g.id} className="card">
                  <div className="card-head">
                    <span className="grow">
                      <strong>{g.place_name}</strong>
                      <small className="muted block">
                        {dayLabel(d)} {clock(d)} · {displayName(person(g.created_by))}님이 모집
                      </small>
                    </span>
                    <span className={'tag' + (full ? '' : ' ok')}>
                      {g.max_members != null ? `${ids.length}/${g.max_members}` : `${ids.length}명`}
                    </span>
                  </div>
                  <div className="lunch-scope-row">
                    <ScopeTag g={g} />
                    {g.scope === 'invite' && g.created_by === me.id && (
                      <button type="button" className="link small" onClick={() => setInviteFor(g)}>
                        초대 추가
                      </button>
                    )}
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
      {inviteFor && <InviteForm g={inviteFor} onClose={() => setInviteFor(null)} onDone={load} />}
      {voteOpen && (
        <VoteForm
          cands={basket}
          onRemove={toggleCand}
          onClose={() => setVoteOpen(false)}
          onDone={() => {
            setBasket([]);
            load();
          }}
        />
      )}
    </div>
  );
}

// 음식 종류 버튼: 검색어 + 카카오 분류 이름으로 거른다
const FOOD_KINDS: { label: string; word: string; match: string[]; group?: string }[] = [
  { label: '한식', word: '한식', match: ['> 한식'] },
  { label: '중식', word: '중식', match: ['> 중식'] },
  { label: '일식', word: '일식', match: ['> 일식'] },
  { label: '양식', word: '양식', match: ['> 양식'] },
  { label: '분식', word: '분식', match: ['> 분식'] },
  { label: '아시아', word: '아시아음식', match: ['> 아시아음식'] },
  { label: '패스트푸드', word: '패스트푸드', match: ['> 패스트푸드'] },
  { label: '카페', word: '카페', match: ['카페'], group: 'CE7' },
];

function PlaceFinder({ onPick, basket, onToggle }: { onPick: (p: Place) => void; basket: Place[]; onToggle: (p: Place) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const markers = useRef<any[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string>('');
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
    (keyword?: string, kind = '') => {
      const k = window.kakao;
      if (!k?.maps?.services) return;
      const places = new k.maps.services.Places();
      const c = map.current.getCenter();
      const food = FOOD_KINDS.find((f) => f.label === kind);
      const opts = { location: c, radius: 1500, sort: k.maps.services.SortBy.DISTANCE, category_group_code: food?.group ?? 'FD6' };
      const word = keyword?.trim() || food?.word;
      if (!word) {
        places.categorySearch('FD6', (data: Place[], status: string) => show(status === k.maps.services.Status.OK ? data : []), opts);
        return;
      }
      // 종류를 고르면 카카오 분류(예: 음식점 > 중식)로 한 번 더 걸러 정확하게 보여 준다. 최대 3쪽(45곳)까지 모은다.
      const got: Place[] = [];
      places.keywordSearch(
        word,
        (data: Place[], status: string, page: { hasNextPage: boolean; current: number; nextPage: () => void }) => {
          if (status === k.maps.services.Status.OK) got.push(...data);
          if (status === k.maps.services.Status.OK && page?.hasNextPage && page.current < 3) return page.nextPage();
          const list = food ? got.filter((p) => food.match.some((m) => p.category_name.includes(m))) : got;
          show(list.sort((a, b) => Number(a.distance || 0) - Number(b.distance || 0)));
        },
        opts,
      );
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
      <div className="food-kinds" role="radiogroup" aria-label="음식 종류">
        {['', ...FOOD_KINDS.map((f) => f.label)].map((label) => (
          <button
            key={label || 'all'}
            type="button"
            role="radio"
            aria-checked={cat === label}
            className={'chip' + (cat === label ? ' on' : '')}
            disabled={state !== 'ready'}
            onClick={() => {
              setCat(label);
              search(q, label);
            }}
          >
            {label || '전체'}
          </button>
        ))}
      </div>
      <form
        className="search-box"
        onSubmit={(e) => {
          e.preventDefault();
          search(q, cat);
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
            <li key={p.id} className="place-li">
              <button type="button" className="place-row" onClick={() => onPick(p)}>
                <span className="grow min0">
                  <strong className="ellipsis">{p.place_name}</strong>
                  <small className="muted ellipsis block">{lastCat(p)} · {p.road_address_name || p.address_name}</small>
                </span>
                <small className="muted">{p.distance ? `${p.distance}m` : ''}</small>
              </button>
              {(() => {
                const on = basket.some((x) => x.id === p.id);
                return (
                  <button type="button" className={'chip cand-btn' + (on ? ' on' : '')} onClick={() => onToggle(p)} aria-pressed={on} title="장소 투표 후보로 담기">
                    {on ? '✓ 후보' : '+ 후보'}
                  </button>
                );
              })()}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function dayLabel(d: Date) {
  const today = new Date();
  const tmr = new Date();
  tmr.setDate(today.getDate() + 1);
  if (sameDay(d, today)) return '오늘';
  if (sameDay(d, tmr)) return '내일';
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEK[d.getDay()]})`;
}

/** 식당 이름으로 카카오 장소를 찾아 고른다. 결과에 없으면 입력한 이름 그대로 쓸 수도 있다 */
function PlaceSearch({ value, onPick }: { value: Partial<Place>; onPick: (p: Partial<Place>) => void }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState<Place[] | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    loadKakao()
      .then(() => live && setState(window.kakao?.maps?.services ? 'ready' : 'failed'))
      .catch(() => live && setState('failed'));
    return () => {
      live = false;
    };
  }, []);

  // 입력이 멈추면(0.3초) 학교 근처부터 찾는다
  useEffect(() => {
    const word = q.trim();
    if (state !== 'ready' || word.length < 1) {
      setList(null);
      return;
    }
    const t = window.setTimeout(() => {
      const k = window.kakao;
      setBusy(true);
      new k.maps.services.Places().keywordSearch(
        word,
        (data: Place[], status: string) => {
          setBusy(false);
          setList(status === k.maps.services.Status.OK ? data : []);
        },
        { location: new k.maps.LatLng(CENTER.lat, CENTER.lng), radius: 5000, sort: k.maps.services.SortBy.DISTANCE, size: 10 },
      );
    }, 300);
    return () => window.clearTimeout(t);
  }, [q, state]);

  if (value.place_name)
    return (
      <div className="place-picked">
        <Icon name="lunch" size={18} />
        <span className="grow min0">
          <strong className="ellipsis block">{value.place_name}</strong>
          <small className="muted ellipsis block">
            {value.id ? [value.category_name && lastCat(value as Place), value.road_address_name || value.address_name].filter(Boolean).join(' · ') : '직접 입력한 이름'}
          </small>
        </span>
        <button type="button" className="ghost sm" onClick={() => onPick({})}>
          바꾸기
        </button>
      </div>
    );

  const word = q.trim();
  return (
    <div className="place-search">
      <label className="search-box">
        <Icon name="search" size={16} />
        <input
          value={q}
          maxLength={100}
          autoFocus
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (list?.[0]) onPick(list[0]);
            }
          }}
          placeholder={state === 'failed' ? '식당 이름 (지도 검색을 쓸 수 없어요)' : '식당 이름으로 찾기 (예: 개항면)'}
          aria-label="식당 찾기"
        />
        {busy && <Spinner />}
      </label>
      {word && (
        <ul className="place-results" role="listbox" aria-label="찾은 식당">
          {list?.map((p) => (
            <li key={p.id}>
              <button type="button" className="place-row" role="option" aria-selected={false} onClick={() => onPick(p)}>
                <span className="grow min0">
                  <strong className="ellipsis block">{p.place_name}</strong>
                  <small className="muted ellipsis block">
                    {lastCat(p)} · {p.road_address_name || p.address_name}
                  </small>
                </span>
                <small className="muted">{p.distance ? (Number(p.distance) >= 1000 ? `${(Number(p.distance) / 1000).toFixed(1)}km` : `${p.distance}m`) : ''}</small>
              </button>
            </li>
          ))}
          {list && list.length === 0 && <li className="muted small pad">학교 근처에서 찾지 못했어요.</li>}
          <li>
            <button type="button" className="place-row manual" onClick={() => onPick({ place_name: word })}>
              <Icon name="edit" size={14} />
              <span className="grow min0 ellipsis">'{word}' 이름 그대로 쓰기</span>
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}

function GroupForm({ place: initial, onClose, onDone }: { place: Partial<Place>; onClose: () => void; onDone: () => void }) {
  const { me } = useStore();
  const [place, setPlace] = useState<Partial<Place>>(initial);
  const name = place.place_name ?? '';
  const [date, setDate] = useState(() => ymd(new Date()));
  const [time, setTime] = useState('12:00');
  const [note, setNote] = useState('');
  const [scope, setScope] = useState<LunchScope>(() => defaultScope(me.department));
  const [invitees, setInvitees] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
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
            disabled={busy || !name.trim() || (scope === 'invite' && invitees.length === 0)}
            onClick={async () => {
              const [y, mo, dd] = date.split('-').map(Number);
              const [h, m] = time.split(':').map(Number);
              const at = new Date(y, mo - 1, dd, h, m, 0, 0);
              if (Number.isNaN(at.getTime())) return setErr('날짜와 시각을 골라 주세요.');
              if (at.getTime() < Date.now()) return setErr('이미 지난 시각이에요.');
              setBusy(true);
              const { data, error } = await supabase
                .from('lunch_groups')
                .insert({
                  created_by: me.id,
                  place_name: name.trim(),
                  place_id: place.id ?? null,
                  place_address: place.road_address_name || place.address_name || null,
                  place_url: place.place_url ?? null,
                  note: note.trim(),
                  meet_at: at.toISOString(),
                  scope,
                })
                .select('id')
                .single();
              if (!error && scope === 'invite') {
                const r = await supabase.rpc('invite_lunch', { p_group: (data as { id: string }).id, p_users: invitees });
                if (r.error) {
                  setBusy(false);
                  onDone();
                  return setErr('모임은 열었지만 초대를 못 보냈어요: ' + errText(r.error));
                }
              }
              setBusy(false);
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
      <div className="field">
        <span>식당</span>
        <PlaceSearch value={place} onPick={setPlace} />
      </div>
      <div className="grid2">
        <label className="field">
          <span>날짜</span>
          <input type="date" value={date} min={ymd(new Date())} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span>시각</span>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
      </div>
      <div className="quick-days">
        {[0, 1, 2, 3, 4, 5, 6].map((n) => {
          const d = new Date();
          d.setDate(d.getDate() + n);
          const v = ymd(d);
          return (
            <button key={v} type="button" className={'chip' + (date === v ? ' on' : '')} onClick={() => setDate(v)}>
              {n === 0 ? '오늘' : n === 1 ? '내일' : `${d.getDate()}일(${WEEK[d.getDay()]})`}
            </button>
          );
        })}
      </div>
      <label className="field">
        <span>한마디 (선택)</span>
        <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="예: 정문에서 만나요" />
      </label>
      <ScopeField scope={scope} setScope={setScope} invitees={invitees} setInvitees={setInvitees} />
    </Modal>
  );
}

// ── 장소 투표 ─────────────────────────────────────
function VoteCard({
  g,
  meId,
  isAdmin,
  onVote,
  onClose,
  onChanged,
  onInvite,
}: {
  g: Group;
  meId: string;
  isAdmin: boolean;
  onVote: (g: Group, c: Candidate) => void;
  onClose: (g: Group) => void;
  onChanged: () => void;
  onInvite: () => void;
}) {
  const { person } = useStore();
  const d = new Date(g.meet_at);
  const total = g.lunch_votes.length;
  const mine = g.lunch_votes.find((v) => v.user_id === meId)?.candidate_id;
  const count = (c: Candidate) => g.lunch_votes.filter((v) => v.candidate_id === c.id).length;
  const top = Math.max(0, ...g.lunch_candidates.map(count));
  const cands = [...g.lunch_candidates].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const canClose = g.created_by === meId || isAdmin;
  return (
    <li className="card vote-card">
      <div className="card-head">
        <span className="grow">
          <strong>장소 투표 중</strong>
          <small className="muted block">
            {dayLabel(d)} {clock(d)} · {displayName(person(g.created_by))}님이 모집 · {total}명 투표
          </small>
        </span>
        <span className="tag vote">투표</span>
      </div>
      <div className="lunch-scope-row">
        <ScopeTag g={g} />
        {g.scope === 'invite' && g.created_by === meId && (
          <button type="button" className="link small" onClick={onInvite}>
            초대 추가
          </button>
        )}
      </div>
      {g.note && <p>{g.note}</p>}
      <ul className="vote-list">
        {cands.map((c) => {
          const n = count(c);
          const pct = total ? Math.round((n / total) * 100) : 0;
          return (
            <li key={c.id}>
              <button type="button" className={'vote-opt' + (mine === c.id ? ' mine' : '') + (n > 0 && n === top ? ' lead' : '')} onClick={() => onVote(g, c)}>
                <span className="vote-fill" style={{ width: pct + '%' }} />
                <span className="vote-text">
                  <strong className="ellipsis">
                    {mine === c.id && '✓ '}
                    {c.place_name}
                  </strong>
                  {c.category && <small className="muted">{c.category}</small>}
                </span>
                <b className="vote-n">{n}</b>
              </button>
              {c.place_url && (
                <a href={c.place_url} target="_blank" rel="noreferrer" className="link small vote-map">
                  지도
                </a>
              )}
            </li>
          );
        })}
      </ul>
      <div className="avatars">
        {g.lunch_members.map((m) => (
          <Avatar key={m.user_id} p={person(m.user_id)} size={24} />
        ))}
      </div>
      <div className="row">
        <small className="muted grow">{mine ? '다른 곳을 누르면 표를 바꿀 수 있어요.' : '마음에 드는 곳을 누르면 투표하고 모임에 함께해요.'}</small>
        {canClose && (
          <>
            <button
              type="button"
              className="ghost sm"
              onClick={async () => {
                if (!window.confirm('이 투표 모임을 취소할까요?')) return;
                await supabase.from('lunch_groups').delete().eq('id', g.id);
                onChanged();
              }}
            >
              취소
            </button>
            <button type="button" className="primary sm" disabled={total === 0} onClick={() => onClose(g)}>
              마감하고 정하기
            </button>
          </>
        )}
      </div>
    </li>
  );
}

function VoteForm({ cands, onRemove, onClose, onDone }: { cands: Place[]; onRemove: (p: Place) => void; onClose: () => void; onDone: () => void }) {
  const { me } = useStore();
  const [scope, setScope] = useState<LunchScope>(() => defaultScope(me.department));
  const [invitees, setInvitees] = useState<string[]>([]);
  const [date, setDate] = useState(() => ymd(new Date()));
  const [time, setTime] = useState('12:00');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const [y, mo, dd] = date.split('-').map(Number);
    const [h, m] = time.split(':').map(Number);
    const at = new Date(y, mo - 1, dd, h, m, 0, 0);
    if (Number.isNaN(at.getTime())) return setErr('날짜와 시각을 골라 주세요.');
    if (at.getTime() < Date.now()) return setErr('이미 지난 시각이에요.');
    setBusy(true);
    const { error } = await supabase.rpc('create_lunch_vote', {
      p_meet_at: at.toISOString(),
      p_note: note.trim(),
      p_cands: cands.map((p) => ({
        place_name: p.place_name,
        place_id: p.id,
        place_address: p.road_address_name || p.address_name || null,
        place_url: p.place_url || null,
        category: lastCat(p),
      })),
      p_scope: scope,
      p_invitees: scope === 'invite' ? invitees : [],
    });
    setBusy(false);
    if (error) return setErr(errText(error));
    onDone();
    onClose();
  };
  return (
    <Modal
      title="장소 투표 열기"
      onClose={onClose}
      footer={
        <>
          {err && <p className="error grow">{err}</p>}
          <button type="button" className="ghost" onClick={onClose}>
            취소
          </button>
          <button type="button" className="primary" disabled={busy || cands.length < 2 || (scope === 'invite' && invitees.length === 0)} onClick={submit}>
            투표 시작
          </button>
        </>
      }
    >
      <p className="field-label">후보 {cands.length}곳</p>
      <ul className="plain-list cand-list">
        {cands.map((p) => (
          <li key={p.id}>
            <span className="grow min0">
              <strong className="ellipsis">{p.place_name}</strong>
              <small className="muted block ellipsis">
                {lastCat(p)} · {p.distance ? `${p.distance}m` : p.road_address_name}
              </small>
            </span>
            <button type="button" className="icon-btn sm" aria-label="후보에서 빼기" disabled={cands.length <= 2} onClick={() => onRemove(p)}>
              <Icon name="close" size={14} />
            </button>
          </li>
        ))}
      </ul>
      <div className="grid2">
        <label className="field">
          <span>날짜</span>
          <input type="date" value={date} min={ymd(new Date())} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span>시각</span>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
      </div>
      <div className="quick-days">
        {[0, 1, 2, 3, 4, 5, 6].map((n) => {
          const d = new Date();
          d.setDate(d.getDate() + n);
          const v = ymd(d);
          return (
            <button key={v} type="button" className={'chip' + (date === v ? ' on' : '')} onClick={() => setDate(v)}>
              {n === 0 ? '오늘' : n === 1 ? '내일' : `${d.getDate()}일(${WEEK[d.getDay()]})`}
            </button>
          );
        })}
      </div>
      <label className="field">
        <span>한마디 (선택)</span>
        <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="예: 12시 전까지 골라 주세요" />
      </label>
      <ScopeField scope={scope} setScope={setScope} invitees={invitees} setInvitees={setInvitees} />
      <p className="muted small">투표한 사람은 모임에 함께하는 것으로 잡혀요. 모임을 연 사람이 마감하면 가장 많이 받은 곳으로 정해지고 알림이 가요.</p>
    </Modal>
  );
}

/** 초대 모임에 사람 더 부르기 (모임을 연 사람만) */
function InviteForm({ g, onClose, onDone }: { g: Group; onClose: () => void; onDone: () => void }) {
  const { me, people, toast } = useStore();
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const already = [me.id, ...g.lunch_invites.map((i) => i.user_id)];
  const others = people.filter((p) => p.status === 'approved');
  const send = async () => {
    setBusy(true);
    const { error } = await supabase.rpc('invite_lunch', { p_group: g.id, p_users: picked });
    setBusy(false);
    if (error) return toast(errText(error));
    toast(`${picked.length}명을 초대했어요.`);
    onDone();
    onClose();
  };
  return (
    <Modal
      title="점심에 초대하기"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="ghost" onClick={onClose}>
            취소
          </button>
          <button type="button" className="primary" disabled={busy || picked.length === 0} onClick={send}>
            {picked.length ? `${picked.length}명 초대` : '초대'}
          </button>
        </>
      }
    >
      <p className="muted small">이미 초대한 사람은 목록에서 빠져 있어요. 초대받은 사람에게 알림이 가요.</p>
      <PersonPicker people={others} selected={picked} onChange={setPicked} exclude={already} />
    </Modal>
  );
}
