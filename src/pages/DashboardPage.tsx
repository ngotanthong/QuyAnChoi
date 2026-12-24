import { useEffect, useState } from 'react';
import {
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  Plus,
  Users,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  BookOpenText,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  Cell,
} from 'recharts';
import { api } from '../api';
import { getCached, setCached } from '../cache';
import type { OverviewData } from '../types';
import { useAuth } from '../context/AuthContext';
import { formatShortVND, formatVND, formatWeekdayDate, LEDGER_TYPE_META } from '../format';
import { Amount } from '../components/Amount';
import { Avatar, Badge, Button, Card, EmptyState } from '../components/ui';

export function DashboardPage({
  onNavigate,
  onOpenSession,
  onOpenMember,
  onQuickAction,
}: {
  onNavigate: (tab: string) => void;
  onOpenSession: (id: number) => void;
  onOpenMember: (id: number) => void;
  onQuickAction: (action: 'new-session' | 'new-contribution' | 'new-refund') => void;
}) {
  const { isAdmin } = useAuth();
  const cached = getCached<OverviewData>('overview');
  const [data, setData] = useState<OverviewData | null>(cached);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (!getCached('overview')) setLoading(true);
    api
      .get<OverviewData>('/api/overview')
      .then((res) => {
        setCached('overview', res);
        if (active) {
          setData(res);
          setError('');
        }
      })
      .catch((e) => {
        if (active && !getCached('overview')) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Card key={i} className="h-24 animate-pulse bg-muted/50" />
          ))}
        </div>
        <Card className="h-48 animate-pulse bg-muted/50" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <EmptyState
        icon={<AlertTriangle className="h-6 w-6 text-negative" />}
        title="Không tải được dữ liệu tổng quan"
        description={error || 'Vui lòng thử tải lại trang.'}
      />
    );
  }

  const { summary } = data;

  return (
    <div className="space-y-5">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="col-span-2 border-primary/25 bg-accent/40 p-4 lg:col-span-1">
          <div className="flex items-center justify-between text-xs font-medium text-accent-foreground">
            <span>Tiền thực tế quỹ</span>
            <Wallet className="h-4 w-4" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight">
            <Amount value={summary.fundCashBalance} colored={summary.fundCashBalance < 0} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Tiền mặt &amp; tài khoản chung
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Phải thu</span>
            <ArrowDownLeft className="h-4 w-4 text-negative" />
          </div>
          <div className="mt-2 text-xl font-bold text-negative">
            <Amount value={summary.totalReceivable} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {summary.debtorsCount} thành viên âm số dư
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Phải trả</span>
            <ArrowUpRight className="h-4 w-4 text-positive" />
          </div>
          <div className="mt-2 text-xl font-bold text-positive">
            <Amount value={summary.totalPayable} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {summary.creditorsCount} thành viên dương số dư
          </p>
        </Card>

        <Card className="col-span-2 p-4 lg:col-span-1">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Tài sản ròng quỹ</span>
            <CheckCircle2 className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-2 text-xl font-bold">
            <Amount value={summary.netFundEquity} colored={summary.netFundEquity < 0} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            = Thực tế + Phải thu − Phải trả
          </p>
        </Card>
      </div>

      {/* Admin Quick Actions */}
      {isAdmin && (
        <div className="grid grid-cols-3 gap-2.5 sm:flex sm:flex-wrap">
          <Button onClick={() => onQuickAction('new-session')} className="h-11 px-3 text-xs sm:px-4 sm:text-sm">
            <Plus className="h-4 w-4 shrink-0" />
            <span>Tạo buổi đánh</span>
          </Button>
          <Button
            variant="outline"
            onClick={() => onQuickAction('new-contribution')}
            className="h-11 px-3 text-xs sm:px-4 sm:text-sm"
          >
            <ArrowDownLeft className="h-4 w-4 shrink-0 text-positive" />
            <span>Thu đóng quỹ</span>
          </Button>
          <Button
            variant="outline"
            onClick={() => onQuickAction('new-refund')}
            className="h-11 px-3 text-xs sm:px-4 sm:text-sm"
          >
            <ArrowUpRight className="h-4 w-4 shrink-0 text-warning" />
            <span>Hoàn tiền</span>
          </Button>
        </div>
      )}

      {/* Combined Net Member Balance + Bar Chart */}
      {(() => {
        const netMemberBalance = summary.totalPayable - summary.totalReceivable;
        const combinedMembers = [...data.topDebtors, ...data.topCreditors]
          .sort((a, b) => (a.balance || 0) - (b.balance || 0));
        const chartData = combinedMembers.map((m) => ({
          id: m.id,
          name: m.nickname || m.name,
          balance: m.balance || 0,
        }));

        return (
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Tổng hợp công nợ thành viên</h2>
                <p className="text-xs text-muted-foreground">
                  Chênh lệch công nợ ròng:{' '}
                  <Amount value={netMemberBalance} signed colored className="font-bold" />{' '}
                  {netMemberBalance > 0
                    ? '(Quỹ đang nợ TV)'
                    : netMemberBalance < 0
                      ? '(TV đang nợ quỹ)'
                      : '(Cân bằng)'}
                </p>
              </div>
              <button
                onClick={() => onNavigate('members')}
                className="inline-flex items-center text-xs font-medium text-primary hover:underline cursor-pointer"
              >
                Xem tất cả <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {chartData.length === 0 ? (
              <p className="rounded-lg bg-muted/40 py-6 text-center text-xs text-muted-foreground">
                Mọi thành viên đều đang cân bằng số dư 🎉
              </p>
            ) : (
              <>
                <div className="w-full" style={{ height: Math.max(150, Math.min(280, chartData.length * 30 + 24)) }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 16, left: 4, bottom: 4 }}>
                      <XAxis type="number" tickFormatter={formatShortVND} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
                      <YAxis type="category" dataKey="name" width={92} tick={{ fontSize: 11, fill: 'var(--foreground)' }} />
                      <ReferenceLine x={0} stroke="var(--border)" strokeWidth={1.5} />
                      <Tooltip
                        formatter={(val: any) => [formatVND(Number(val), { signed: true }), 'Số dư']}
                        contentStyle={{
                          background: 'var(--card)',
                          border: '1px solid var(--border)',
                          borderRadius: '0.75rem',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="balance" radius={[4, 4, 4, 4]} barSize={18}>
                        {chartData.map((entry) => (
                          <Cell key={entry.id} fill={entry.balance >= 0 ? 'var(--positive)' : 'var(--negative)'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {combinedMembers.map((m) => (
                    <button
                      key={m.id}
                      onClick={() => onOpenMember(m.id)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-1 text-xs hover:bg-muted cursor-pointer"
                    >
                      <Avatar name={m.name} color={m.avatar_color} size="sm" />
                      <span className="font-medium text-foreground">{m.name}</span>
                      <Amount value={m.balance || 0} signed colored className="font-semibold" />
                    </button>
                  ))}
                </div>
              </>
            )}
          </Card>
        );
      })()}

      {/* Recent Sessions */}
      <Card className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">Buổi đánh gần đây</h2>
          <button
            onClick={() => onNavigate('sessions')}
            className="inline-flex items-center text-xs font-medium text-primary hover:underline cursor-pointer"
          >
            Tất cả ({summary.counts.total_sessions}) <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {data.recentSessions.length === 0 ? (
          <EmptyState
            icon={<CalendarDays className="h-5 w-5" />}
            title="Chưa có buổi đánh nào"
            description={
              isAdmin
                ? 'Nhấn "Tạo buổi đánh" để bắt đầu điểm danh và tính tiền sân cầu.'
                : 'Khi Admin tạo buổi đánh mới, thông tin sẽ hiển thị tại đây.'
            }
            action={
              isAdmin ? (
                <Button size="sm" onClick={() => onQuickAction('new-session')}>
                  <Plus className="h-4 w-4" /> Tạo buổi đầu tiên
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="divide-y divide-border">
            {data.recentSessions.map((s) => (
              <button
                key={s.id}
                onClick={() => onOpenSession(s.id)}
                className="flex w-full items-center justify-between gap-3 py-3 text-left transition-colors hover:bg-muted/40 rounded-lg px-2 cursor-pointer"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-semibold text-foreground">{s.title}</span>
                    <Badge tone={s.status === 'SETTLED' ? 'primary' : 'warning'}>
                      {s.status === 'SETTLED' ? `Đã chốt v${s.settlement_version}` : 'Nháp'}
                    </Badge>
                    {Boolean(s.shuttle_male_x2) && <Badge tone="neutral">Nam x2</Badge>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                    <span>{formatWeekdayDate(s.play_date)}</span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3 w-3" /> {s.total_players || 0} người
                    </span>
                    {s.location && <span className="truncate">{s.location}</span>}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Amount value={s.total_expense || 0} className="text-sm font-semibold text-foreground" />
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </div>
              </button>
            ))}
          </div>
        )}
      </Card>

      {/* Recent Ledger Transparency */}
      <Card className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">Biến động sổ quỹ mới nhất</h2>
          <button
            onClick={() => onNavigate('ledger')}
            className="inline-flex items-center text-xs font-medium text-primary hover:underline cursor-pointer"
          >
            Xem sổ quỹ <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {data.recentLedger.length === 0 ? (
          <div className="flex flex-col items-center py-6 text-center text-xs text-muted-foreground">
            <BookOpenText className="mb-2 h-5 w-5" />
            Chưa có giao dịch tài chính nào được ghi nhận.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {data.recentLedger.slice(0, 6).map((entry) => {
              const meta = LEDGER_TYPE_META[entry.entry_type] || { short: entry.entry_type, tone: 'neutral' };
              const desc = String(entry.description || '').trim();
              const dotIdx = desc.indexOf(' · ');
              const cleanTitle =
                dotIdx !== -1
                  ? desc.slice(dotIdx + 3).replace(/^(Quỹ chi:|Ứng tiền:)\s*/i, '').trim()
                  : desc;
              const cleanSub =
                dotIdx !== -1
                  ? desc.slice(0, dotIdx).trim()
                  : entry.member_name || 'Giao dịch quỹ';

              return (
                <button
                  key={entry.id}
                  onClick={() => onNavigate('ledger')}
                  className="flex w-full items-center justify-between gap-3 py-2.5 text-left hover:bg-muted/30 rounded-lg px-1 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Badge tone={meta.tone}>{meta.short}</Badge>
                      <span className="truncate text-sm font-semibold text-foreground">{cleanTitle}</span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">{cleanSub}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <Amount
                      value={entry.fund_cash_delta !== 0 ? entry.fund_cash_delta : entry.amount}
                      signed={entry.fund_cash_delta !== 0}
                      colored={entry.fund_cash_delta !== 0}
                      className="text-sm font-bold"
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
