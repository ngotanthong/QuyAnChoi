import { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import { BarChart3, Trophy, Crown, CalendarRange, ChevronLeft, ChevronRight, Eye, Activity, Flame, Sparkles, RotateCcw } from 'lucide-react';
import { api } from '../api';
import { getCached, setCached } from '../cache';
import { useAuth } from '../context/AuthContext';
import { getVisitorIdentity } from '../identity';
import { CATEGORY_META, formatDateTime, formatShortVND, formatVND } from '../format';
import { Amount } from '../components/Amount';
import { Avatar, Button, Card, EmptyState, useToast } from '../components/ui';
import { WrappedSummaryModal } from '../components/WrappedSummaryModal';
import type { WrappedSummaryCard } from '../summaryImage';
import type { ExpenseCategory } from '../types';

interface StatsData {
  monthlyExpenses: Array<{
    month: string;
    sessions_count: number;
    court: number;
    shuttle: number;
    food: number;
    drink: number;
    other: number;
    total: number;
  }>;
  categoryTotals: Array<{ category: ExpenseCategory; total: number; count: number }>;
  topContributors: Array<{ id: number; name: string; avatar_color: string; total_contributed: number; contribution_count: number }>;
  topAttendance: Array<{ id: number; name: string; avatar_color: string; sessions_played: number; guests_brought: number }>;
  topStreaks?: Array<{ id: number; name: string; avatar_color: string; current_streak: number; best_streak: number }>;
  totals: {
    settled_sessions: number;
    total_spent: number;
    total_cash_in: number;
    total_cash_out: number;
  };
}

interface ActivitySummaryData {
  period: 'week' | 'month';
  offset: number;
  label: string;
  startDate: string;
  endDate: string;
  totals: {
    sessionsCount: number;
    totalPlayers: number;
    totalExpense: number;
    totalContributed: number;
  };
  members: Array<{
    id: number;
    name: string;
    avatar_color: string;
    gender: 'MALE' | 'FEMALE';
    sessionsPlayed: number;
    guestsBrought: number;
    periodCharge: number;
    periodContributed: number;
    currentBalance: number;
  }>;
}

const CHART_COLORS: Record<ExpenseCategory, string> = {
  COURT: '#2563eb',
  SHUTTLE: '#d97706',
  FOOD: '#059669',
  DRINK: '#0284c7',
  OTHER: '#64748b',
};

const ACTION_LABELS: Record<string, string> = {
  app_open: 'Mở ứng dụng',
  identity_set: 'Chọn danh tính',
  view_tab: 'Chuyển tab',
  view_session: 'Xem buổi đánh',
  view_member: 'Xem thành viên',
  view_bill: 'Mở bill tổng hợp',
  save_bill: 'Tải/sao chép bill',
  view_qr: 'Xem mã QR',
  report_payment: 'Báo đã chuyển khoản',
  view_recap: 'Xem nhìn lại tháng',
  claim_badge: 'Nhận huy hiệu mới',
  view_summary: 'Xem thẻ tóm tắt',
  share_summary: 'Chia sẻ/tải tóm tắt',
};

const TAB_NAMES: Record<string, string> = {
  dashboard: 'Tổng quan',
  sessions: 'Buổi đánh',
  members: 'Thành viên',
  ledger: 'Sổ quỹ',
  stats: 'Thống kê',
  settings: 'Cài đặt',
  auth: 'Đăng nhập Admin',
};

interface AdminAnalyticsData {
  totals: {
    visitsToday: number;
    visitsWeek: number;
    visitsMonth: number;
    visitsAll: number;
    uniqueDevicesMonth: number;
    uniqueMembersMonth: number;
  };
  topVisitors: Array<{
    member_id: number;
    name: string;
    avatar_color: string;
    visits_count: number;
    actions_count: number;
    last_seen_at: string;
  }>;
  recentLogs: Array<{
    id: number;
    device_id: string;
    member_id: number | null;
    member_name: string;
    avatar_color: string;
    action: string;
    target_id: string | null;
    meta: Record<string, any> | null;
    created_at: string;
  }>;
}

export function StatsPage() {
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const cached = getCached<StatsData>('stats');
  const [data, setData] = useState<StatsData | null>(cached);
  const [loading, setLoading] = useState(!cached);
  const [analytics, setAnalytics] = useState<AdminAnalyticsData | null>(() =>
    isAdmin ? getCached<AdminAnalyticsData>('admin:analytics') : null
  );
  const [resettingAnalytics, setResettingAnalytics] = useState(false);
  const [wrappedCards, setWrappedCards] = useState<WrappedSummaryCard[]>([]);
  const [showWrapped, setShowWrapped] = useState(false);

  const [period, setPeriod] = useState<'month' | 'week'>('month');
  const [offset, setOffset] = useState(0);
  const summaryKey = `stats:summary:${period}:${offset}`;
  const [summary, setSummary] = useState<ActivitySummaryData | null>(() =>
    getCached<ActivitySummaryData>(summaryKey)
  );

  useEffect(() => {
    if (!getCached('stats')) setLoading(true);
    api
      .get<StatsData>('/api/stats?months=6')
      .then((res) => {
        setCached('stats', res);
        setData(res);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const key = `stats:summary:${period}:${offset}`;
    const hit = getCached<ActivitySummaryData>(key);
    if (hit) setSummary(hit);
    api
      .get<ActivitySummaryData>(`/api/stats/activity-summary?period=${period}&offset=${offset}`)
      .then((res) => {
        setCached(key, res);
        setSummary(res);
      })
      .catch(() => {});
  }, [period, offset]);

  useEffect(() => {
    const id = getVisitorIdentity()?.memberId;
    const url = id ? `/api/stats/wrapped-summaries?memberId=${id}` : '/api/stats/wrapped-summaries';
    api
      .get<{ cards: WrappedSummaryCard[] }>(url)
      .then((res) => {
        if (Array.isArray(res.cards)) setWrappedCards(res.cards);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    api
      .get<AdminAnalyticsData>('/api/admin/analytics')
      .then((res) => {
        setCached('admin:analytics', res);
        setAnalytics(res);
      })
      .catch(() => {});
  }, [isAdmin]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => <Card key={i} className="h-24 animate-pulse bg-muted/50" />)}
        </div>
        <Card className="h-64 animate-pulse bg-muted/50" />
      </div>
    );
  }

  if (!data) {
    return <EmptyState icon={<BarChart3 className="h-6 w-6" />} title="Không tải được thống kê" />;
  }

  const pieData = data.categoryTotals
    .filter((c) => c.total > 0)
    .map((c) => ({
      name: CATEGORY_META[c.category]?.label || c.category,
      value: c.total,
      color: CHART_COLORS[c.category] || '#64748b',
    }));

  const avgPerSession = data.totals.settled_sessions > 0
    ? Math.round(data.totals.total_spent / data.totals.settled_sessions)
    : 0;

  return (
    <div className="space-y-4">
      {wrappedCards.length > 0 && (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-primary/25 bg-accent/35 p-4">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-sm font-bold text-foreground">
              <Sparkles className="h-4 w-4 text-warning" />
              <span>Tóm tắt định kỳ (Tuần · Tháng · 6T · 12T)</span>
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Hiện có {wrappedCards.length} thẻ tóm tắt sẵn sàng tải ảnh &amp; chia sẻ vào nhóm.
            </p>
          </div>
          <Button size="sm" onClick={() => setShowWrapped(true)}>
            <Sparkles className="h-4 w-4" />
            <span>Xem {wrappedCards.length} thẻ</span>
          </Button>
        </Card>
      )}

      <WrappedSummaryModal
        open={showWrapped}
        cards={wrappedCards}
        onClose={() => setShowWrapped(false)}
      />

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Buổi đã chốt</p>
          <p className="mt-1 font-mono text-xl font-bold text-foreground">{data.totals.settled_sessions}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Tổng chi đã chốt</p>
          <Amount value={data.totals.total_spent} className="mt-1 block text-xl font-bold text-foreground" />
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Trung bình / buổi</p>
          <Amount value={avgPerSession} className="mt-1 block text-xl font-bold text-primary" />
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Tổng thực thu / chi quỹ</p>
          <div className="mt-1 space-y-0.5 text-xs font-semibold">
            <div className="text-positive">Thu: <Amount value={data.totals.total_cash_in} /></div>
            <div className="text-negative">Chi: <Amount value={data.totals.total_cash_out} /></div>
          </div>
        </Card>
      </div>

      {/* Weekly / Monthly Activity & Member Status Summary */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <CalendarRange className="h-4 w-4 text-primary" /> Tóm tắt hoạt động thành viên
          </h2>

          <div className="flex rounded-lg border border-border bg-muted/60 p-0.5">
            {[
              { id: 'month', label: 'Theo tháng' },
              { id: 'week', label: 'Theo tuần' },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  setPeriod(t.id as 'month' | 'week');
                  setOffset(0);
                }}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  period === t.id ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Period Navigator */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-2 py-1.5">
          <button
            onClick={() => setOffset((o) => Math.max(-36, o - 1))}
            className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-card text-foreground cursor-pointer"
            aria-label="Kỳ trước"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-xs font-semibold text-foreground sm:text-sm">
            {summary?.label || 'Đang tải...'}
          </span>
          <button
            disabled={offset >= 0}
            onClick={() => setOffset((o) => Math.min(0, o + 1))}
            className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-card text-foreground disabled:opacity-30 cursor-pointer"
            aria-label="Kỳ sau"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {summary && (
          <>
            {/* 4 compact period KPIs */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg bg-muted/40 px-3 py-2">
                <p className="text-[11px] text-muted-foreground">Số buổi</p>
                <p className="font-mono text-sm font-bold text-foreground">{summary.totals.sessionsCount} buổi</p>
              </div>
              <div className="rounded-lg bg-muted/40 px-3 py-2">
                <p className="text-[11px] text-muted-foreground">Lượt đánh</p>
                <p className="font-mono text-sm font-bold text-primary">{summary.totals.totalPlayers} lượt</p>
              </div>
              <div className="rounded-lg bg-muted/40 px-3 py-2">
                <p className="text-[11px] text-muted-foreground">Tổng chi</p>
                <Amount value={summary.totals.totalExpense} className="text-sm font-bold text-foreground" />
              </div>
              <div className="rounded-lg bg-muted/40 px-3 py-2">
                <p className="text-[11px] text-muted-foreground">Đã đóng trong kỳ</p>
                <Amount value={summary.totals.totalContributed} className="text-sm font-bold text-positive" />
              </div>
            </div>

            {/* Member activity table */}
            {summary.members.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">Chưa có thành viên hoạt động.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full min-w-[460px] text-left text-xs">
                  <thead className="border-b border-border bg-muted/50 text-[11px] text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Thành viên</th>
                      <th className="px-2 py-2 text-center font-medium">Số buổi</th>
                      <th className="px-2 py-2 text-right font-medium">Phát sinh</th>
                      <th className="px-2 py-2 text-right font-medium">Đã đóng</th>
                      <th className="px-3 py-2 text-right font-medium">Số dư hiện tại</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {summary.members.map((m) => (
                      <tr key={m.id} className="hover:bg-muted/20">
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <Avatar name={m.name} color={m.avatar_color} size="sm" />
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-foreground">{m.name}</p>
                              {m.guestsBrought > 0 && (
                                <p className="text-[10px] text-muted-foreground">Dẫn {m.guestsBrought} khách</p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-2 py-2.5 text-center font-mono font-semibold text-foreground">
                          {m.sessionsPlayed > 0 ? m.sessionsPlayed : <span className="text-muted-foreground">0</span>}
                        </td>
                        <td className="px-2 py-2.5 text-right">
                          {m.periodCharge > 0 ? (
                            <Amount value={m.periodCharge} className="font-medium text-foreground" />
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-2 py-2.5 text-right">
                          {m.periodContributed > 0 ? (
                            <Amount value={m.periodContributed} className="font-medium text-positive" />
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold">
                          {m.currentBalance < 0 ? (
                            <span className="text-negative font-mono">Nợ {formatVND(-m.currentBalance)}</span>
                          ) : m.currentBalance > 0 ? (
                            <span className="text-positive font-mono">Dư +{formatVND(m.currentBalance)}</span>
                          ) : (
                            <span className="text-muted-foreground">Đủ</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Card>

      {/* Charts */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4 lg:col-span-2">
          <h2 className="mb-3 text-sm font-semibold text-foreground">Chi phí theo tháng (6 tháng gần nhất)</h2>
          {data.monthlyExpenses.length === 0 ? (
            <p className="py-12 text-center text-xs text-muted-foreground">Chưa có buổi đánh đã chốt để thống kê.</p>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.monthlyExpenses} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }} />
                  <YAxis tickFormatter={formatShortVND} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} width={48} />
                  <Tooltip
                    formatter={(val: any, name: any) => [formatVND(Number(val)), String(name)]}
                    contentStyle={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                      borderRadius: '0.75rem',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="court" name="Tiền sân" stackId="a" fill="#2563eb" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="shuttle" name="Tiền cầu" stackId="a" fill="#d97706" />
                  <Bar dataKey="food" name="Ăn uống" stackId="a" fill="#059669" />
                  <Bar dataKey="drink" name="Nước uống" stackId="a" fill="#0284c7" />
                  <Bar dataKey="other" name="Khác" stackId="a" fill="#64748b" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-foreground">Cơ cấu chi phí</h2>
          {pieData.length === 0 ? (
            <p className="py-12 text-center text-xs text-muted-foreground">Chưa có dữ liệu.</p>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="48%"
                    innerRadius={48}
                    outerRadius={76}
                    paddingAngle={2}
                  >
                    {pieData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val: any) => formatVND(Number(val))}
                    contentStyle={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                      borderRadius: '0.75rem',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/* Top Contributors & Top Attendance */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <Crown className="h-4 w-4 text-amber-500" /> Top đóng tiền nhiều nhất
          </h2>
          {!data.topContributors || data.topContributors.length === 0 ? (
            <p className="py-10 text-center text-xs text-muted-foreground">Chưa có dữ liệu đóng quỹ.</p>
          ) : (
            <div className="space-y-2">
              {data.topContributors.map((m, idx) => {
                const rankStyle =
                  idx === 0
                    ? 'border-amber-400/50 bg-amber-500/10'
                    : idx === 1
                    ? 'border-slate-400/40 bg-slate-500/10'
                    : idx === 2
                    ? 'border-orange-400/40 bg-orange-500/10'
                    : 'border-transparent hover:bg-muted/30';
                const badgeStyle =
                  idx === 0
                    ? 'bg-amber-500 text-white'
                    : idx === 1
                    ? 'bg-slate-500 text-white'
                    : idx === 2
                    ? 'bg-orange-500 text-white'
                    : 'bg-secondary text-muted-foreground';

                return (
                  <div
                    key={m.id}
                    className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 ${rankStyle}`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${badgeStyle}`}
                      >
                        {idx + 1}
                      </span>
                      <Avatar name={m.name} color={m.avatar_color} size={idx < 3 ? 'md' : 'sm'} />
                      <div className="min-w-0">
                        <p className={`truncate text-foreground ${idx < 3 ? 'text-sm font-bold' : 'text-sm font-medium'}`}>
                          {m.name}
                        </p>
                        <p className="text-[11px] text-muted-foreground">{m.contribution_count} lần đóng</p>
                      </div>
                    </div>
                    <Amount
                      value={m.total_contributed}
                      className={`shrink-0 font-bold text-positive ${idx === 0 ? 'text-base' : 'text-sm'}`}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <Trophy className="h-4 w-4 text-warning" /> Thành viên chuyên cần
          </h2>
          {data.topAttendance.length === 0 ? (
            <p className="py-10 text-center text-xs text-muted-foreground">Chưa có dữ liệu điểm danh đã chốt.</p>
          ) : (
            <div className="space-y-2">
              {data.topAttendance.map((m, idx) => {
                const rankStyle =
                  idx === 0
                    ? 'border-amber-400/50 bg-amber-500/10'
                    : idx === 1
                    ? 'border-slate-400/40 bg-slate-500/10'
                    : idx === 2
                    ? 'border-orange-400/40 bg-orange-500/10'
                    : 'border-transparent hover:bg-muted/30';
                const badgeStyle =
                  idx === 0
                    ? 'bg-amber-500 text-white'
                    : idx === 1
                    ? 'bg-slate-500 text-white'
                    : idx === 2
                    ? 'bg-orange-500 text-white'
                    : 'bg-secondary text-muted-foreground';

                return (
                  <div
                    key={m.id}
                    className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 ${rankStyle}`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${badgeStyle}`}
                      >
                        {idx + 1}
                      </span>
                      <Avatar name={m.name} color={m.avatar_color} size={idx < 3 ? 'md' : 'sm'} />
                      <div className="min-w-0">
                        <p className={`truncate text-foreground ${idx < 3 ? 'text-sm font-bold' : 'text-sm font-medium'}`}>
                          {m.name}
                        </p>
                        {m.guests_brought > 0 && (
                          <p className="text-[11px] text-muted-foreground">Đã dẫn {m.guests_brought} khách</p>
                        )}
                      </div>
                    </div>
                    <span className={`shrink-0 font-mono font-bold text-primary ${idx === 0 ? 'text-base' : 'text-sm'}`}>
                      {m.sessions_played} buổi
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Top Streak Leaderboard */}
      <Card className="p-4">
        <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <Flame className="h-4 w-4 text-warning" /> Top Streak (Chuỗi đi đánh liên tiếp)
        </h2>
        {!data.topStreaks || data.topStreaks.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted-foreground">
            Chưa có ai đạt chuỗi từ 2 buổi liên tiếp trở lên.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {data.topStreaks.map((m, idx) => {
              const rankStyle =
                idx === 0
                  ? 'border-amber-400/50 bg-amber-500/10'
                  : idx === 1
                    ? 'border-slate-400/40 bg-slate-500/10'
                    : idx === 2
                      ? 'border-orange-400/40 bg-orange-500/10'
                      : 'border-border hover:bg-muted/30';
              const badgeStyle =
                idx === 0
                  ? 'bg-amber-500 text-white'
                  : idx === 1
                    ? 'bg-slate-500 text-white'
                    : idx === 2
                      ? 'bg-orange-500 text-white'
                      : 'bg-secondary text-muted-foreground';

              return (
                <div
                  key={m.id}
                  className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 ${rankStyle}`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${badgeStyle}`}
                    >
                      {idx + 1}
                    </span>
                    <Avatar name={m.name} color={m.avatar_color} size={idx < 3 ? 'md' : 'sm'} />
                    <div className="min-w-0">
                      <p className={`truncate text-foreground ${idx < 3 ? 'text-sm font-bold' : 'text-sm font-medium'}`}>
                        {m.name}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Kỷ lục: {m.best_streak} buổi liên tiếp
                      </p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 font-mono font-bold ${
                      m.current_streak > 0 ? 'text-warning' : 'text-muted-foreground'
                    } ${idx === 0 ? 'text-base' : 'text-sm'}`}
                  >
                    {m.current_streak > 0 && <Flame className="h-3.5 w-3.5" />}
                    {m.current_streak} buổi
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Admin-only Visitor & Activity Analytics */}
      {isAdmin && analytics && (
        <div className="space-y-4 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-bold text-foreground">
                Thống kê lượt truy cập <span className="text-xs font-normal text-muted-foreground">(Chỉ Admin xem)</span>
              </h2>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={resettingAnalytics}
              onClick={async () => {
                if (!window.confirm('Xoá toàn bộ dữ liệu thống kê lượt truy cập và lịch sử thao tác để bắt đầu đếm lại?')) {
                  return;
                }
                setResettingAnalytics(true);
                try {
                  await api.post('/api/admin/analytics/reset', {});
                  const empty: AdminAnalyticsData = {
                    totals: {
                      visitsToday: 0,
                      visitsWeek: 0,
                      visitsMonth: 0,
                      visitsAll: 0,
                      uniqueDevicesMonth: 0,
                      uniqueMembersMonth: 0,
                    },
                    topVisitors: [],
                    recentLogs: [],
                  };
                  setAnalytics(empty);
                  setCached('admin:analytics', empty);
                  toast('Đã reset bộ đếm thống kê lượt truy cập!', 'success');
                } catch (e: any) {
                  toast(e?.message || 'Không reset được bộ đếm.', 'error');
                } finally {
                  setResettingAnalytics(false);
                }
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{resettingAnalytics ? 'Đang reset...' : 'Reset bộ đếm'}</span>
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card className="p-3.5">
              <p className="text-xs text-muted-foreground">Hôm nay</p>
              <p className="mt-1 text-xl font-bold font-mono text-foreground">{analytics.totals.visitsToday}</p>
              <p className="text-[11px] text-muted-foreground">lượt mở web</p>
            </Card>
            <Card className="p-3.5">
              <p className="text-xs text-muted-foreground">7 ngày qua</p>
              <p className="mt-1 text-xl font-bold font-mono text-foreground">{analytics.totals.visitsWeek}</p>
              <p className="text-[11px] text-muted-foreground">lượt mở web</p>
            </Card>
            <Card className="p-3.5">
              <p className="text-xs text-muted-foreground">30 ngày qua</p>
              <p className="mt-1 text-xl font-bold font-mono text-primary">{analytics.totals.visitsMonth}</p>
              <p className="text-[11px] text-muted-foreground">
                {analytics.totals.uniqueMembersMonth} TV · {analytics.totals.uniqueDevicesMonth} thiết bị
              </p>
            </Card>
            <Card className="p-3.5">
              <p className="text-xs text-muted-foreground">Tổng cộng</p>
              <p className="mt-1 text-xl font-bold font-mono text-foreground">{analytics.totals.visitsAll}</p>
              <p className="text-[11px] text-muted-foreground">lượt mở web</p>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <Eye className="h-4 w-4 text-primary" /> Top hay vào web (30 ngày)
              </h3>
              {analytics.topVisitors.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">Chưa có dữ liệu truy cập.</p>
              ) : (
                <div className="space-y-2">
                  {analytics.topVisitors.map((v, idx) => (
                    <div
                      key={v.member_id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-secondary font-mono text-[11px] font-bold text-muted-foreground">
                          {idx + 1}
                        </span>
                        <Avatar name={v.name} color={v.avatar_color} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-foreground">{v.name}</p>
                          <p className="text-[11px] text-muted-foreground">
                            Gần nhất: {formatDateTime(v.last_seen_at)}
                          </p>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-mono text-sm font-bold text-primary">{v.visits_count} lượt</p>
                        <p className="text-[11px] text-muted-foreground">{v.actions_count} thao tác</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-4">
              <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <Activity className="h-4 w-4 text-primary" /> Hoạt động gần đây
              </h3>
              {analytics.recentLogs.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">Chưa có lịch sử thao tác.</p>
              ) : (
                <div className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
                  {analytics.recentLogs.map((l) => {
                    const label = ACTION_LABELS[l.action] || l.action;
                    const detail =
                      l.action === 'view_tab' && l.target_id
                        ? TAB_NAMES[l.target_id] || l.target_id
                        : l.action === 'view_session' && l.target_id
                          ? `Buổi #${l.target_id}`
                          : l.action === 'view_member' && l.target_id
                            ? `TV #${l.target_id}`
                            : '';
                    return (
                      <div
                        key={l.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2.5 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <Avatar name={l.member_name} color={l.avatar_color} size="sm" />
                          <div className="min-w-0">
                            <p className="truncate text-foreground">
                              <span className="font-semibold">{l.member_name}</span>{' '}
                              <span className="text-muted-foreground">{label}</span>
                              {detail ? <span className="font-medium text-primary"> · {detail}</span> : null}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 text-[10px] text-muted-foreground">
                          {formatDateTime(l.created_at)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
