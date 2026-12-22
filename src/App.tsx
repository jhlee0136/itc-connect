import { useEffect, useState } from 'react';
import { ORG_DOMAIN, signInWithGoogle, signOut, takeLoginError, useAuth } from './auth';
import { errText } from './supabase';
import { StoreProvider, useStore } from './store';
import { go, useRoute } from './router';
import { Icon, Spinner } from './ui';
import { refreshPush } from './push';
import ChatPage from './pages/ChatPage';
import TasksPage from './pages/TasksPage';
import CalendarPage from './pages/CalendarPage';
import LunchPage from './pages/LunchPage';
import NotificationsPage from './pages/NotificationsPage';
import AdminPage from './pages/AdminPage';
import MePage from './pages/MePage';
import SearchPage from './pages/SearchPage';
import DashboardPage from './pages/DashboardPage';
import InstallHint from './components/InstallHint';
import MessagePopups from './components/MessagePopups';

export default function App() {
  const { session, me, setMe, ready, reload } = useAuth();

  // 가입 직후에는 프로필이 막 만들어지는 중일 수 있다
  useEffect(() => {
    if (ready && session && !me) {
      const t = setTimeout(reload, 1200);
      return () => clearTimeout(t);
    }
  }, [ready, session, me, reload]);

  if (!ready) return <Splash />;
  if (!session) return <Login />;
  if (!me) return <Splash />;
  if (me.status === 'pending') return <Waiting email={me.email} name={me.name} />;
  if (me.status !== 'approved') return <Blocked status={me.status} />;
  return (
    <StoreProvider me={me} setMe={setMe}>
      <Shell />
    </StoreProvider>
  );
}

function Splash() {
  return (
    <div className="center-screen">
      <img src="icon-192.png" alt="" width={72} height={72} className="splash-logo" />
      <Spinner />
    </div>
  );
}

function Login() {
  const [busy, setBusy] = useState(false);
  // Google 로그인에서 돌아왔는데 오류가 있으면 보여 준다
  const [err, setErr] = useState<string | null>(takeLoginError);
  return (
    <div className="login">
      <div className="login-card">
        <img src="icon-192.png" alt="" width={84} height={84} />
        <h1>ITC CONNECT</h1>
        <p className="login-sub">인하공업전문대학 업무 메신저</p>
        <button
          type="button"
          className="google-btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setErr(null);
            try {
              await signInWithGoogle();
            } catch (e) {
              setErr(errText(e));
              setBusy(false);
            }
          }}
        >
          <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
            <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
            <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
            <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
          </svg>
          {busy ? '이동하는 중…' : 'Google 계정으로 로그인'}
        </button>
        {err && <p className="error">{err}</p>}
        <p className="login-note">
          학교 계정(@{ORG_DOMAIN})으로 로그인하세요.
          <br />
          처음 로그인하면 관리자 승인 후 사용할 수 있어요.
        </p>
      </div>
      <InstallHint />
    </div>
  );
}

function Waiting({ email, name }: { email: string; name: string }) {
  return (
    <div className="center-screen">
      <div className="state-card">
        <Icon name="clock" size={32} />
        <h1>승인을 기다리고 있어요</h1>
        <p>
          {name || email}님의 가입 요청이 관리자에게 전달됐어요.
          <br />
          승인되면 이 화면이 바로 바뀌어요.
        </p>
        <p className="muted">{email}</p>
        <button type="button" className="ghost" onClick={signOut}>
          다른 계정으로 로그인
        </button>
      </div>
    </div>
  );
}

function Blocked({ status }: { status: string }) {
  return (
    <div className="center-screen">
      <div className="state-card">
        <Icon name="lock" size={32} />
        <h1>{status === 'rejected' ? '가입이 승인되지 않았어요' : '사용이 중지된 계정이에요'}</h1>
        <p>필요하면 관리자에게 문의해 주세요.</p>
        <button type="button" className="ghost" onClick={signOut}>
          로그아웃
        </button>
      </div>
    </div>
  );
}

const NAV = [
  { path: '', match: ['', 'room'], icon: 'chat', label: '대화' },
  { path: 'tasks', match: ['tasks', 'task', 'dashboard'], icon: 'task', label: '업무' },
  { path: 'calendar', match: ['calendar'], icon: 'calendar', label: '일정' },
  { path: 'lunch', match: ['lunch'], icon: 'lunch', label: '점심' },
  { path: 'notifications', match: ['notifications'], icon: 'bell', label: '알림' },
];

function Shell() {
  const route = useRoute();
  const { me, rooms, unreadNoti, toastText } = useStore();
  const top = route[0] ?? '';
  const chatUnread = rooms.reduce((n, r) => n + (r.muted ? 0 : r.unread), 0);

  useEffect(() => {
    refreshPush();
  }, []);

  // Ctrl+K / ⌘K: 통합 검색
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        go('search');
      }
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, []);

  const badge = (icon: string) => (icon === 'chat' ? chatUnread : icon === 'bell' ? unreadNoti : 0);
  const inRoom = top === 'room' && !!route[1];

  const page = (() => {
    switch (top) {
      case 'tasks':
      case 'task':
        return <TasksPage openId={top === 'task' ? route[1] : undefined} />;
      case 'dashboard':
        return <DashboardPage />;
      case 'calendar':
        return <CalendarPage openId={route[1]} />;
      case 'lunch':
        return <LunchPage />;
      case 'notifications':
        return <NotificationsPage />;
      case 'admin':
        return me.role === 'admin' ? <AdminPage /> : <ChatPage route={[]} />;
      case 'me':
        return <MePage />;
      case 'search':
        return <SearchPage />;
      default:
        return <ChatPage route={route} />;
    }
  })();

  return (
    <div className={'shell' + (inRoom ? ' in-room' : '')}>
      <nav className="rail" aria-label="메뉴">
        <img src="icon-192.png" alt="ITC CONNECT" className="rail-logo" width={36} height={36} />
        {NAV.map((n) => (
          <a key={n.icon} href={'#/' + n.path} className={'rail-item' + (n.match.includes(top) ? ' on' : '')} aria-label={n.label}>
            <Icon name={n.icon} size={22} />
            <span>{n.label}</span>
            {badge(n.icon) > 0 && <b className="dot-count">{badge(n.icon) > 99 ? '99+' : badge(n.icon)}</b>}
          </a>
        ))}
        <span className="rail-sep" aria-hidden="true" />
        <a href="#/search" className={'rail-item' + (top === 'search' ? ' on' : '')} aria-label="검색 (Ctrl+K)" title="검색 (Ctrl+K)">
          <Icon name="search" size={22} />
          <span>검색</span>
        </a>
        <span className="grow" />
        {me.role === 'admin' && (
          <a href="#/admin" className={'rail-item' + (top === 'admin' ? ' on' : '')} aria-label="관리">
            <Icon name="shield" size={22} />
            <span>관리</span>
          </a>
        )}
        <a href="#/me" className={'rail-item' + (top === 'me' ? ' on' : '')} aria-label="내 정보">
          <Icon name="user" size={22} />
          <span>내 정보</span>
        </a>
      </nav>
      <main className="main">{page}</main>
      <nav className="tabbar" aria-label="메뉴">
        {NAV.map((n) => (
          <button key={n.icon} type="button" className={'tab' + (n.match.includes(top) ? ' on' : '')} onClick={() => go(n.path)}>
            <Icon name={n.icon} size={22} />
            <span>{n.label}</span>
            {badge(n.icon) > 0 && <b className="dot-count">{badge(n.icon) > 99 ? '99+' : badge(n.icon)}</b>}
          </button>
        ))}
        <button type="button" className={'tab' + (top === 'me' || top === 'admin' ? ' on' : '')} onClick={() => go('me')}>
          <Icon name="user" size={22} />
          <span>내 정보</span>
        </button>
      </nav>
      <MessagePopups />
      {toastText && (
        <div className="toast" role="status">
          {toastText}
        </div>
      )}
    </div>
  );
}
