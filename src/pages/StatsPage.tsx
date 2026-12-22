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
import { BarChart3, Trophy, Crown, CalendarRange, ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '../api';
import { getCached, setCached } from '../cache';
import { CATEGORY_META, formatShortVND, formatVND } from '../format';
import { Amount } from '../components/Amount';
import { Avatar, Card, EmptyState } from '../components/ui';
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

export function StatsPage() {
  const cached = getCached<StatsData>('stats');
  const [data, setData] = useState<StatsData | null>(cached);
  const [loading, setLoading] = useState(!cached);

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
    </div>
  );
}
