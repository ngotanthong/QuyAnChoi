import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  CalendarDays,
  Users,
  BookOpenText,
  BarChart3,
  Settings,
  Sun,
  Moon,
  Lock,
  ShieldCheck,
  Snowflake,
  UserRound,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { Card, ToastProvider } from './components/ui';
import { NoelSnowfall, WelcomeSplashOverlay } from './components/SeasonalDecor';
import { IdentityModal } from './components/IdentityModal';
import { getVisitorIdentity, setVisitorIdentity, trackEvent, type VisitorIdentity } from './identity';
import { api, subscribeApiBusy } from './api';
import { getCached, setCached } from './cache';

const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const SessionsPage = lazy(() => import('./pages/SessionsPage').then((m) => ({ default: m.SessionsPage })));
const SessionDetailPage = lazy(() => import('./pages/SessionDetailPage').then((m) => ({ default: m.SessionDetailPage })));
const MembersPage = lazy(() => import('./pages/MembersPage').then((m) => ({ default: m.MembersPage })));
const LedgerPage = lazy(() => import('./pages/LedgerPage').then((m) => ({ default: m.LedgerPage })));
const StatsPage = lazy(() => import('./pages/StatsPage').then((m) => ({ default: m.StatsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const AdminAuthPage = lazy(() => import('./pages/AdminAuthPage').then((m) => ({ default: m.AdminAuthPage })));

function PageFallback() {
  return (
    <div className="space-y-3">
      <Card className="h-24 animate-pulse bg-muted/50" />
      <Card className="h-44 animate-pulse bg-muted/50" />
    </div>
  );
}

type NavTab = 'dashboard' | 'sessions' | 'members' | 'ledger' | 'stats' | 'settings' | 'auth';

const TAB_TITLES: Record<NavTab, string> = {
  dashboard: 'Tổng quan quỹ',
  sessions: 'Buổi đánh',
  members: 'Thành viên',
  ledger: 'Sổ quỹ',
  stats: 'Thống kê',
  settings: 'Cài đặt & Sao lưu',
  auth: 'Quản trị Admin',
};

function AppShell() {
  const { isAdmin, needsSetup, admin } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [externalMemberId, setExternalMemberId] = useState<number | null>(null);
  const [createSessionTrigger, setCreateSessionTrigger] = useState(0);
  const [quickLedger, setQuickLedger] = useState<{
    type: 'FUND_CONTRIBUTION' | 'MEMBER_REFUND';
    memberId?: number;
    amount?: number;
  } | null>(null);
  const [clubName, setClubName] = useState(() => getCached<any>('overview')?.clubInfo?.name || 'Đập hụt');
  const [apiBusy, setApiBusy] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  const [identity, setIdentity] = useState<VisitorIdentity | null>(() => getVisitorIdentity());
  const [identityMembers, setIdentityMembers] = useState<any[]>(() =>
    getCached<any[]>(isAdmin ? 'members:admin' : 'members:public') || getCached<any[]>('members:public') || []
  );
  const [showIdentityModal, setShowIdentityModal] = useState(false);
  const appOpenLoggedRef = useRef(false);
  const [noelMode, setNoelMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('qcl_noel');
      if (saved === '0') return false;
      if (saved === '1') return true;
    } catch {}
    return new Date().getMonth() === 11; // Auto-enable in December (Noel)
  });

  const toggleNoel = () => {
    setNoelMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('qcl_noel', next ? '1' : '0');
      } catch {}
      return next;
    });
  };

  useEffect(() => subscribeApiBusy(setApiBusy), []);

  useEffect(() => {
    let active = true;
    const minWait = new Promise((r) => setTimeout(r, 750));
    const maxWait = setTimeout(() => {
      if (active) setShowSplash(false);
    }, 1800);

    // Prefetch all main tabs in parallel on startup so switching tabs is instant
    const overviewPromise = api
      .get('/api/overview')
      .then((res) => {
        setCached('overview', res);
        if (active && res?.clubInfo?.name) setClubName(res.clubInfo.name);
      })
      .catch(() => {});

    Promise.all([overviewPromise, minWait]).finally(() => {
      clearTimeout(maxWait);
      if (active) setShowSplash(false);
    });

    Promise.allSettled([
      api.get('/api/sessions').then((res) => {
        setCached('sessions:ALL', res.sessions);
        const topIds: number[] = (res.sessions || []).slice(0, 3).map((s: any) => s.id);
        for (const sid of topIds) {
          api.get(`/api/sessions/${sid}`).then((sData) => setCached(`session:${sid}`, sData)).catch(() => {});
        }
      }),
      api.get(isAdmin ? '/api/admin/members' : '/api/members').then((res) => {
        setCached(isAdmin ? 'members:admin' : 'members:public', res.members);
        if (!isAdmin) setCached('members:public', res.members);
        if (active && Array.isArray(res.members)) {
          setIdentityMembers(res.members);
        }
      }),
      api.get('/api/ledger?limit=10&offset=0').then((res) => setCached('ledger:default', res)),
      api.get('/api/stats?months=6').then((res) => setCached('stats', res)),
      api.get('/api/stats/activity-summary?period=month&offset=0').then((res) =>
        setCached('stats:summary:month:0', res)
      ),
    ]);
    return () => {
      active = false;
      clearTimeout(maxWait);
    };
  }, [isAdmin]);

  useEffect(() => {
    if (!appOpenLoggedRef.current) {
      appOpenLoggedRef.current = true;
      trackEvent('app_open');
    }
  }, []);

  useEffect(() => {
    if (!showSplash && !identity && identityMembers.length > 0) {
      setShowIdentityModal(true);
    }
  }, [showSplash, identity, identityMembers.length]);

  const handleSelectIdentity = (next: VisitorIdentity) => {
    setVisitorIdentity(next);
    setIdentity(next);
    setShowIdentityModal(false);
    trackEvent('identity_set', next.memberId ?? 'guest', { isGuest: next.isGuest });
  };

  const navigate = (tab: NavTab) => {
    setActiveTab(tab);
    if (tab !== 'sessions') setSelectedSessionId(null);
    trackEvent('view_tab', tab);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const openSession = (id: number) => {
    setSelectedSessionId(id);
    setActiveTab('sessions');
    trackEvent('view_session', id);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const openMember = (id: number) => {
    setExternalMemberId(id);
    setActiveTab('members');
    trackEvent('view_member', id);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const handleQuickAction = (action: 'new-session' | 'new-contribution' | 'new-refund') => {
    if (action === 'new-session') {
      setSelectedSessionId(null);
      setActiveTab('sessions');
      setCreateSessionTrigger((n) => n + 1);
    } else if (action === 'new-contribution') {
      setQuickLedger({ type: 'FUND_CONTRIBUTION' });
      setActiveTab('ledger');
    } else if (action === 'new-refund') {
      setQuickLedger({ type: 'MEMBER_REFUND' });
      setActiveTab('ledger');
    }
  };

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: 'Tổng quan', icon: <LayoutDashboard className="h-5 w-5" /> },
    { id: 'sessions', label: 'Buổi đánh', icon: <CalendarDays className="h-5 w-5" /> },
    { id: 'members', label: 'Thành viên', icon: <Users className="h-5 w-5" /> },
    { id: 'ledger', label: 'Sổ quỹ', icon: <BookOpenText className="h-5 w-5" /> },
    { id: 'stats', label: 'Thống kê', icon: <BarChart3 className="h-5 w-5" /> },
  ];

  const pageTitle = selectedSessionId ? 'Chi tiết buổi đánh' : TAB_TITLES[activeTab];

  return (
    <div className="flex min-h-dvh bg-background text-foreground">
      <WelcomeSplashOverlay visible={showSplash} />
      <IdentityModal
        open={showIdentityModal}
        members={identityMembers}
        currentIdentity={identity}
        onSelect={handleSelectIdentity}
        onClose={() => setShowIdentityModal(false)}
        allowDismiss={Boolean(identity)}
      />
      <NoelSnowfall enabled={noelMode} />

      {/* Desktop Sidebar (ZFlow sidebar tokens) */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar md:flex sticky top-0 h-dvh">
        <div className={`flex items-center gap-3 border-b border-sidebar-border px-5 py-4 md:h-[68px] ${noelMode ? 'noel-frost-bar' : ''}`}>
          <img src="/icons/icon.svg" alt="Logo" className="h-9 w-9 rounded-xl shadow-xs" />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-sidebar-foreground">
              {clubName} {noelMode ? '❄️' : ''}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {isAdmin ? `Admin: ${admin?.username}` : 'Chế độ xem minh bạch'}
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => navigate(item.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                    : 'text-sidebar-foreground/80 hover:bg-secondary hover:text-foreground'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}

          {isAdmin && (
            <button
              onClick={() => navigate('settings')}
              className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                  : 'text-sidebar-foreground/80 hover:bg-secondary hover:text-foreground'
              }`}
            >
              <Settings className="h-5 w-5" />
              <span>Cài đặt &amp; Sao lưu</span>
            </button>
          )}
        </nav>

        <div className="space-y-2 border-t border-sidebar-border p-3">
          {identity && (
            <button
              onClick={() => setShowIdentityModal(true)}
              className="flex w-full items-center justify-between rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground hover:bg-muted cursor-pointer"
              title="Đổi người đang xem"
            >
              <span className="truncate">Đang xem: {identity.memberName}</span>
              <UserRound className="h-4 w-4 shrink-0 text-primary" />
            </button>
          )}
          <button
            onClick={toggleNoel}
            className="flex w-full items-center justify-between rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground hover:bg-muted cursor-pointer"
          >
            <span>{noelMode ? 'Hiệu ứng Noel: Bật' : 'Hiệu ứng Noel: Tắt'}</span>
            <Snowflake className={`h-4 w-4 ${noelMode ? 'text-sky-500' : 'text-muted-foreground'}`} />
          </button>
          <button
            onClick={toggleTheme}
            className="flex w-full items-center justify-between rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground hover:bg-muted cursor-pointer"
          >
            <span>{theme === 'dark' ? 'Giao diện tối' : 'Giao diện sáng'}</span>
            {theme === 'dark' ? <Moon className="h-4 w-4 text-primary" /> : <Sun className="h-4 w-4 text-warning" />}
          </button>
          {!isAdmin && (
            <button
              onClick={() => navigate('auth')}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3.5 py-2.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 cursor-pointer"
            >
              {needsSetup ? <ShieldCheck className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
              <span>{needsSetup ? 'Thiết lập Admin' : 'Đăng nhập Admin'}</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top App Bar */}
        <header className={`sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-border bg-background/90 px-4 py-3 backdrop-blur-md pt-safe md:h-[68px] ${noelMode ? 'noel-frost-bar' : ''}`}>
          {apiBusy && (
            <div className="pointer-events-none absolute right-0 bottom-0 left-0 h-0.5 overflow-hidden bg-primary/15">
              <div className="h-full w-1/3 animate-[loading-slide_1s_ease-in-out_infinite] bg-primary" />
            </div>
          )}
          <div className="flex min-w-0 items-center gap-2.5">
            <img src="/icons/icon.svg" alt="Logo" className="h-8 w-8 rounded-lg md:hidden" />
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold text-foreground sm:text-lg">{pageTitle}</h1>
              <p className="text-[11px] text-muted-foreground md:hidden truncate">
                {clubName} ·{' '}
                {identity ? (
                  <button
                    type="button"
                    onClick={() => setShowIdentityModal(true)}
                    className="font-medium text-primary hover:underline cursor-pointer"
                  >
                    {identity.memberName}
                  </button>
                ) : isAdmin ? (
                  'Admin'
                ) : (
                  'Xem công khai'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={toggleNoel}
              className={`flex h-9 w-9 items-center justify-center rounded-lg border bg-card hover:bg-muted md:hidden cursor-pointer ${
                noelMode ? 'border-sky-400/50 text-sky-500' : 'border-border text-muted-foreground'
              }`}
              aria-label="Bật/tắt hiệu ứng Noel"
              title="Hiệu ứng Noel"
            >
              <Snowflake className="h-4 w-4" />
            </button>
            <button
              onClick={toggleTheme}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-muted md:hidden cursor-pointer"
              aria-label="Đổi giao diện sáng/tối"
            >
              {theme === 'dark' ? <Moon className="h-4 w-4 text-primary" /> : <Sun className="h-4 w-4 text-warning" />}
            </button>
            {isAdmin ? (
              <button
                onClick={() => navigate('settings')}
                className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium cursor-pointer ${
                  activeTab === 'settings'
                    ? 'border-primary bg-accent text-accent-foreground'
                    : 'border-border bg-card text-foreground hover:bg-muted'
                }`}
              >
                <ShieldCheck className="h-4 w-4 text-positive" />
                <span className="hidden sm:inline">Quản trị</span>
              </button>
            ) : (
              <button
                onClick={() => navigate('auth')}
                className="flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90 cursor-pointer"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>{needsSetup ? 'Thiết lập' : 'Admin'}</span>
              </button>
            )}
          </div>
        </header>

        {/* Page body */}
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
          <div
            key={`${activeTab}:${selectedSessionId ?? ''}`}
            className="animate-[page-enter_0.18s_cubic-bezier(0.16,1,0.3,1)]"
          >
            <Suspense fallback={<PageFallback />}>
            {activeTab === 'dashboard' && (
              <DashboardPage
                identity={identity}
                blockPopups={showSplash || showIdentityModal || !identity}
                onNavigate={(t) => navigate(t as NavTab)}
                onOpenSession={openSession}
                onOpenMember={openMember}
                onQuickAction={handleQuickAction}
              />
            )}

            {activeTab === 'sessions' && !selectedSessionId && (
              <SessionsPage
                onOpenSession={openSession}
                openCreateTrigger={createSessionTrigger}
                onClearTrigger={() => setCreateSessionTrigger(0)}
              />
            )}

            {activeTab === 'sessions' && selectedSessionId && (
              <SessionDetailPage
                sessionId={selectedSessionId}
                onBack={() => setSelectedSessionId(null)}
                onOpenMember={openMember}
              />
            )}

            {activeTab === 'members' && (
              <MembersPage
                externalMemberId={externalMemberId}
                onClearExternalMember={() => setExternalMemberId(null)}
                onQuickLedger={(type, memberId, amount) => {
                  setQuickLedger({ type, memberId, amount });
                  setActiveTab('ledger');
                }}
              />
            )}

            {activeTab === 'ledger' && (
              <LedgerPage
                quickAction={quickLedger}
                onClearQuickAction={() => setQuickLedger(null)}
              />
            )}

            {activeTab === 'stats' && <StatsPage />}

            {activeTab === 'settings' && isAdmin && (
              <SettingsPage onLoggedOut={() => navigate('dashboard')} />
            )}

            {activeTab === 'settings' && !isAdmin && (
              <AdminAuthPage
                onSuccess={() => navigate('settings')}
                onBack={() => navigate('dashboard')}
              />
            )}

            {activeTab === 'auth' && (
              <AdminAuthPage
                onSuccess={() => navigate('dashboard')}
                onBack={() => navigate('dashboard')}
              />
            )}
            </Suspense>
          </div>
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (App-like PWA feel) */}
      <nav
        className="fixed right-0 bottom-0 left-0 z-40 grid grid-cols-5 border-t border-border bg-card/95 backdrop-blur-md pb-safe md:hidden"
        aria-label="Điều hướng chính"
      >
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => navigate(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium transition-all duration-150 active:scale-95 cursor-pointer ${
                active ? 'text-primary' : 'text-muted-foreground'
              }`}
            >
              <span className={`flex h-7 w-11 items-center justify-center rounded-full transition-colors duration-150 ${active ? 'bg-accent' : ''}`}>
                {item.icon}
              </span>
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <AppShell />
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
