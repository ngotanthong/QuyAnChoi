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
  BookOpenText,
  QrCode,
  Download,
  Copy,
  Check,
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
import { Avatar, Badge, Button, Card, EmptyState, Modal, useToast } from '../components/ui';
import { trackEvent, type VisitorIdentity } from '../identity';

interface MemberLite {
  id: number;
  name: string;
  avatar_color: string;
  balance: number;
}

export function DashboardPage({
  identity,
  onNavigate,
  onOpenSession,
  onOpenMember,
  onQuickAction,
}: {
  identity?: VisitorIdentity | null;
  onNavigate: (tab: string) => void;
  onOpenSession: (id: number) => void;
  onOpenMember: (id: number) => void;
  onQuickAction: (action: 'new-session' | 'new-contribution' | 'new-refund') => void;
}) {
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const cached = getCached<OverviewData>('overview');
  const [data, setData] = useState<OverviewData | null>(cached);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState('');
  const [myMember, setMyMember] = useState<MemberLite | null>(() => {
    if (!identity?.memberId) return null;
    const list =
      getCached<MemberLite[]>(isAdmin ? 'members:admin' : 'members:public') ||
      getCached<MemberLite[]>('members:public') ||
      [];
    return list.find((m) => m.id === identity.memberId) || null;
  });
  const [mySessionsMonth, setMySessionsMonth] = useState<number | null>(() => {
    if (!identity?.memberId) return null;
    const summary = getCached<any>('stats:summary:month:0');
    const row = summary?.members?.find((m: any) => m.id === identity.memberId);
    return typeof row?.sessionsPlayed === 'number' ? row.sessionsPlayed : null;
  });
  const [showQrModal, setShowQrModal] = useState(false);
  const [savingQr, setSavingQr] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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

  useEffect(() => {
    let active = true;
    const memberId = identity?.memberId;
    if (!memberId) {
      setMyMember(null);
      setMySessionsMonth(null);
      return;
    }
    const list =
      getCached<MemberLite[]>(isAdmin ? 'members:admin' : 'members:public') ||
      getCached<MemberLite[]>('members:public') ||
      [];
    const hit = list.find((m) => m.id === memberId);
    if (hit) setMyMember(hit);

    const monthCache = getCached<any>('stats:summary:month:0');
    const monthHit = monthCache?.members?.find((m: any) => m.id === memberId);
    if (typeof monthHit?.sessionsPlayed === 'number') {
      setMySessionsMonth(monthHit.sessionsPlayed);
    }

    api
      .get<{ members: MemberLite[] }>('/api/members')
      .then((res) => {
        if (!active || !Array.isArray(res.members)) return;
        const found = res.members.find((m) => m.id === memberId);
        if (found) setMyMember(found);
      })
      .catch(() => {});

    api
      .get<any>('/api/stats/activity-summary?period=month&offset=0')
      .then((res) => {
        if (!active) return;
        const found = res?.members?.find((m: any) => m.id === memberId);
        if (typeof found?.sessionsPlayed === 'number') {
          setMySessionsMonth(found.sessionsPlayed);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [identity?.memberId, isAdmin]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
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

  const { summary, bankInfo } = data;
  const myBalance = myMember?.balance ?? 0;
  const myDebt = myBalance < 0 ? Math.max(0, Math.round(Math.abs(myBalance))) : 0;
  const hasBank = Boolean(bankInfo?.bank_bin && bankInfo?.account_number);
  const myCleanName = (myMember?.name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .trim();
  const transferContent = `${bankInfo?.transfer_prefix || 'QCL'} ${myCleanName}`.trim();
  const qrUrl =
    hasBank && myDebt > 0
      ? `https://img.vietqr.io/image/${encodeURIComponent(bankInfo.bank_bin!)}-${encodeURIComponent(
          bankInfo.account_number!
        )}-compact2.png?amount=${myDebt}&addInfo=${encodeURIComponent(transferContent)}${
          bankInfo.account_name ? `&accountName=${encodeURIComponent(bankInfo.account_name)}` : ''
        }`
      : '';

  const handleCopy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(label);
      toast(`Đã sao chép ${label}`, 'success');
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      toast('Không sao chép được', 'error');
    }
  };

  const handleSaveQr = async () => {
    if (!qrUrl || !myMember) return;
    setSavingQr(true);
    try {
      const resp = await fetch(qrUrl);
      const blob = await resp.blob();
      const fileName = `vietqr-${myCleanName.toLowerCase().replace(/\s+/g, '-') || myMember.id}.png`;
      const file = new File([blob], fileName, { type: blob.type || 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `QR đóng quỹ - ${myMember.name}` });
        return;
      }
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(objUrl);
      toast('Đã lưu ảnh QR!', 'success');
    } catch (e: any) {
      if (e?.name !== 'AbortError') {
        window.open(qrUrl, '_blank');
      }
    } finally {
      setSavingQr(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Personalized "Của tôi" Card */}
      {myMember && (
        <Card
          className={`p-4 border ${
            myBalance < 0
              ? 'border-negative/35 bg-negative-soft/60'
              : myBalance > 0
                ? 'border-positive/30 bg-positive-soft/50'
                : 'border-primary/25 bg-accent/35'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <Avatar name={myMember.name} color={myMember.avatar_color} size="md" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="truncate text-sm font-bold text-foreground">
                    Của tôi · {myMember.name}
                  </p>
                  <Badge tone={myBalance < 0 ? 'negative' : myBalance > 0 ? 'positive' : 'neutral'}>
                    {myBalance < 0 ? 'Cần đóng thêm' : myBalance > 0 ? 'Đang dư' : 'Cân bằng'}
                  </Badge>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {mySessionsMonth !== null
                    ? `Tháng này đã đánh ${mySessionsMonth} buổi`
                    : 'Chúc bạn một ngày vui vẻ!'}
                </p>
              </div>
            </div>

            <div className="text-right">
              <p className="text-[11px] text-muted-foreground">Số dư hiện tại</p>
              <Amount value={myBalance} signed colored className="text-xl font-extrabold" />
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {myDebt > 0 && hasBank && (
              <Button
                size="sm"
                onClick={() => {
                  setShowQrModal(true);
                  trackEvent('view_qr', myMember.id, { source: 'dashboard_me', amount: myDebt });
                }}
              >
                <QrCode className="h-4 w-4" />
                <span>Đóng tiền ngay ({formatVND(myDebt)})</span>
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => onOpenMember(myMember.id)}>
              <span>Xem chi tiết của tôi</span>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      )}

      {/* VietQR Modal for Quick Payment */}
      {myMember && myDebt > 0 && hasBank && (
        <Modal
          open={showQrModal}
          onClose={() => setShowQrModal(false)}
          title={`Đóng quỹ · ${myMember.name}`}
          maxWidth="max-w-sm"
        >
          <div className="space-y-3 text-center">
            <p className="text-xs text-muted-foreground">
              Quét mã VietQR để chuyển đúng số tiền còn thiếu
            </p>
            <div className="flex justify-center rounded-2xl border border-border bg-white p-3">
              <img src={qrUrl} alt="Mã VietQR chuyển khoản" className="w-full max-w-[240px] rounded-lg" />
            </div>
            <div className="space-y-1.5 rounded-xl bg-muted/50 p-3 text-left text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Số tiền</span>
                <button
                  type="button"
                  onClick={() => handleCopy('số tiền', String(myDebt))}
                  className="inline-flex items-center gap-1 font-mono font-bold text-negative cursor-pointer"
                >
                  {formatVND(myDebt)}
                  {copiedKey === 'số tiền' ? <Check className="h-3.5 w-3.5 text-positive" /> : <Copy className="h-3.5 w-3.5 text-muted-foreground" />}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Nội dung CK</span>
                <button
                  type="button"
                  onClick={() => handleCopy('nội dung CK', transferContent)}
                  className="inline-flex items-center gap-1 font-mono font-semibold text-foreground cursor-pointer"
                >
                  {transferContent}
                  {copiedKey === 'nội dung CK' ? <Check className="h-3.5 w-3.5 text-positive" /> : <Copy className="h-3.5 w-3.5 text-muted-foreground" />}
                </button>
              </div>
            </div>
            <Button className="w-full" onClick={handleSaveQr} disabled={savingQr}>
              <Download className="h-4 w-4" />
              <span>{savingQr ? 'Đang tải QR...' : 'Lưu ảnh QR'}</span>
            </Button>
          </div>
        </Modal>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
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
