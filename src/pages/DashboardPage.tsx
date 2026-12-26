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
  Sparkles,
  Send,
  X,
  Trophy,
  Clock,
  ChevronDown,
  Lock,
  Award,
  Flame,
  HeartHandshake,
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
import { getCached, invalidateCache, setCached } from '../cache';
import type { OverviewData } from '../types';
import { useAuth } from '../context/AuthContext';
import { formatDateTime, formatShortVND, formatVND, formatWeekdayDate, LEDGER_TYPE_META } from '../format';
import { Amount } from '../components/Amount';
import { Avatar, Badge, Button, Card, EmptyState, Modal, useToast } from '../components/ui';
import { WrappedSummaryModal, getSeenSummaryKeys } from '../components/WrappedSummaryModal';
import type { WrappedSummaryCard } from '../summaryImage';
import { getDeviceId, trackEvent, type VisitorIdentity } from '../identity';

interface MemberLite {
  id: number;
  name: string;
  avatar_color: string;
  balance: number;
}

interface PaymentReport {
  id: number;
  member_id: number;
  member_name: string;
  avatar_color: string;
  amount: number;
  note: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  created_at: string;
}

interface MemberRecap {
  memberId: number;
  name: string;
  avatar_color: string;
  monthLabel: string;
  sessionsPlayed: number;
  attendanceRank: number | null;
  contribRank: number | null;
  totalActiveMembers: number;
  guestsBrought: number;
  periodContributed: number;
  currentBalance: number;
  visitsLast30d: number;
  pendingReportCount: number;
  currentStreak?: number;
  bestStreak?: number;
  topBuddy?: {
    id: number;
    name: string;
    avatar_color: string;
    sharedSessions: number;
    sharedFood: number;
    scope: 'month' | 'all';
  } | null;
  badges: Array<{
    id: string;
    label: string;
    tone: 'primary' | 'positive' | 'negative' | 'warning' | 'neutral';
    desc: string;
  }>;
  badgeCatalog?: Array<{
    id: string;
    title: string;
    howTo: string;
    tone: 'primary' | 'positive' | 'negative' | 'warning' | 'neutral';
    unlocked: boolean;
    progress: string;
  }>;
}

function getClaimedBadges(memberId: number): string[] {
  try {
    const raw = localStorage.getItem(`qcl_claimed_badges:${memberId}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveClaimedBadges(memberId: number, ids: string[]): void {
  try {
    localStorage.setItem(`qcl_claimed_badges:${memberId}`, JSON.stringify(Array.from(new Set(ids))));
  } catch {
    // ignore storage errors
  }
}

export function DashboardPage({
  identity,
  blockPopups = false,
  onNavigate,
  onOpenSession,
  onOpenMember,
  onQuickAction,
}: {
  identity?: VisitorIdentity | null;
  blockPopups?: boolean;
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
  const [reportingPay, setReportingPay] = useState(false);
  const [hasPendingReport, setHasPendingReport] = useState(false);
  const [pendingReports, setPendingReports] = useState<PaymentReport[]>([]);
  const [processingReportId, setProcessingReportId] = useState<number | null>(null);
  const [showRecapModal, setShowRecapModal] = useState(false);
  const [recap, setRecap] = useState<MemberRecap | null>(null);
  const [loadingRecap, setLoadingRecap] = useState(false);
  const [showBadgeGuide, setShowBadgeGuide] = useState(false);
  const [newBadgesToClaim, setNewBadgesToClaim] = useState<MemberRecap['badges']>([]);
  const [showCelebrateModal, setShowCelebrateModal] = useState(false);
  const [wrappedCards, setWrappedCards] = useState<WrappedSummaryCard[]>([]);
  const [showWrappedModal, setShowWrappedModal] = useState(false);
  const [seenTick, setSeenTick] = useState(0);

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

    api
      .get<MemberRecap>(`/api/members/${memberId}/recap`)
      .then((res) => {
        if (!active || !res) return;
        setRecap(res);
        if (res.pendingReportCount > 0) setHasPendingReport(true);
        const claimed = getClaimedBadges(memberId);
        const unclaimed = (res.badges || []).filter((b) => !claimed.includes(b.id));
        if (unclaimed.length > 0) {
          setNewBadgesToClaim(unclaimed);
          setShowCelebrateModal(true);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [identity?.memberId, isAdmin]);

  // Fetch auto-generated Wrapped Summaries (week, month, 6m, 12m) & auto-open unseen cards
  // ONLY after the visitor has chosen their identity and splash/identity modals are closed.
  useEffect(() => {
    if (!identity || blockPopups) return;
    let active = true;
    const url = identity.memberId
      ? `/api/stats/wrapped-summaries?memberId=${identity.memberId}`
      : '/api/stats/wrapped-summaries';
    api
      .get<{ cards: WrappedSummaryCard[] }>(url)
      .then((res) => {
        if (!active || !Array.isArray(res.cards) || res.cards.length === 0) return;
        setWrappedCards(res.cards);
        const seen = getSeenSummaryKeys();
        const hasUnseen = res.cards.some((c) => !seen.includes(c.key));
        if (hasUnseen) {
          setShowWrappedModal(true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [identity, blockPopups]);

  const handleClaimBadges = () => {
    if (!identity?.memberId || newBadgesToClaim.length === 0) {
      setShowCelebrateModal(false);
      return;
    }
    const existing = getClaimedBadges(identity.memberId);
    const next = [...existing, ...newBadgesToClaim.map((b) => b.id)];
    saveClaimedBadges(identity.memberId, next);
    trackEvent('claim_badge', identity.memberId, {
      badges: newBadgesToClaim.map((b) => b.id),
    });
    toast(
      newBadgesToClaim.length === 1
        ? `Đã nhận huy hiệu "${newBadgesToClaim[0].label}"!`
        : `Đã nhận ${newBadgesToClaim.length} huy hiệu mới!`,
      'success'
    );
    setNewBadgesToClaim([]);
    setShowCelebrateModal(false);
  };

  // Admin: load pending payment reports queue
  useEffect(() => {
    if (!isAdmin) {
      setPendingReports([]);
      return;
    }
    let active = true;
    api
      .get<{ reports: PaymentReport[] }>('/api/admin/payment-reports')
      .then((res) => {
        if (!active || !Array.isArray(res.reports)) return;
        setPendingReports(res.reports.filter((r) => r.status === 'PENDING'));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAdmin]);

  const handleReportPayment = async () => {
    if (!myMember || myDebt <= 0) return;
    setReportingPay(true);
    try {
      const res = await api.post<{ ok: boolean; duplicate?: boolean }>('/api/payment-reports', {
        memberId: myMember.id,
        amount: myDebt,
        deviceId: getDeviceId(),
      });
      setHasPendingReport(true);
      trackEvent('report_payment', myMember.id, { amount: myDebt });
      toast(
        res.duplicate
          ? 'Bạn đã gửi báo chuyển khoản trước đó rồi, Admin đang kiểm tra nhé!'
          : 'Đã báo chuyển khoản! Chờ Admin duyệt để cập nhật số dư.',
        'success'
      );
      if (isAdmin) {
        api
          .get<{ reports: PaymentReport[] }>('/api/admin/payment-reports')
          .then((r) => setPendingReports((r.reports || []).filter((x) => x.status === 'PENDING')))
          .catch(() => {});
      }
    } catch (e: any) {
      toast(e?.message || 'Không gửi được báo chuyển khoản.', 'error');
    } finally {
      setReportingPay(false);
    }
  };

  const handleReviewReport = async (report: PaymentReport, action: 'approve' | 'reject') => {
    setProcessingReportId(report.id);
    const prev = pendingReports;
    setPendingReports((list) => list.filter((r) => r.id !== report.id));
    toast(action === 'approve' ? 'Đang duyệt & ghi Thu...' : 'Đang từ chối yêu cầu...', 'info');
    try {
      await api.post(`/api/admin/payment-reports/${report.id}/${action}`, {});
      invalidateCache();
      toast(
        action === 'approve'
          ? `Đã duyệt ${formatVND(report.amount)} của ${report.member_name} vào Sổ quỹ!`
          : `Đã từ chối báo chuyển khoản của ${report.member_name}.`,
        'success'
      );
      api
        .get<OverviewData>('/api/overview')
        .then((res) => {
          setCached('overview', res);
          setData(res);
        })
        .catch(() => {});
      if (identity?.memberId === report.member_id) {
        api
          .get<{ members: MemberLite[] }>('/api/members')
          .then((res) => {
            const found = res.members?.find((m) => m.id === report.member_id);
            if (found) setMyMember(found);
          })
          .catch(() => {});
      }
    } catch (e: any) {
      setPendingReports(prev);
      toast(e?.message || 'Thao tác thất bại.', 'error');
    } finally {
      setProcessingReportId(null);
    }
  };

  const handleOpenRecap = () => {
    if (!myMember) return;
    setShowRecapModal(true);
    setLoadingRecap(true);
    trackEvent('view_recap', myMember.id);
    api
      .get<MemberRecap>(`/api/members/${myMember.id}/recap`)
      .then((res) => {
        setRecap(res);
        if (res.pendingReportCount > 0) setHasPendingReport(true);
      })
      .catch(() => {
        toast('Không tải được tổng kết tháng.', 'error');
      })
      .finally(() => setLoadingRecap(false));
  };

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
      {/* Personalized "Của tôi" Card — Mobile-first crisp layout */}
      {myMember && (
        <Card
          className={`overflow-hidden border p-4 sm:p-5 ${
            myBalance < 0
              ? 'border-negative/30 bg-gradient-to-br from-negative-soft/80 via-card to-card'
              : myBalance > 0
                ? 'border-positive/30 bg-gradient-to-br from-positive-soft/75 via-card to-card'
                : 'border-primary/25 bg-gradient-to-br from-accent/60 via-card to-card'
          }`}
        >
          {/* Header row: avatar + name + status badge */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <Avatar name={myMember.name} color={myMember.avatar_color} size="md" />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Của tôi
                </p>
                <p className="truncate text-base font-bold text-foreground leading-tight">
                  {myMember.name}
                </p>
              </div>
            </div>
            <Badge
              tone={myBalance < 0 ? 'negative' : myBalance > 0 ? 'positive' : 'neutral'}
              className="shrink-0"
            >
              {myBalance < 0 ? 'Cần đóng' : myBalance > 0 ? 'Đang dư' : 'Cân bằng'}
            </Badge>
          </div>

          {/* Balance hero row + compact monthly chip */}
          <div className="mt-4 flex items-end justify-between gap-3 rounded-2xl border border-border/70 bg-background/70 px-3.5 py-3">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-muted-foreground">Số dư quỹ cá nhân</p>
              <Amount value={myBalance} signed colored className="mt-0.5 block text-2xl font-extrabold tracking-tight" />
            </div>
            <div className="shrink-0 text-right">
              <p className="text-[11px] text-muted-foreground">Tháng này</p>
              <p className="mt-0.5 text-sm font-bold text-foreground">
                {mySessionsMonth !== null ? `${mySessionsMonth} buổi` : '—'}
              </p>
              {(recap?.currentStreak ?? 0) >= 2 && (
                <p className="mt-0.5 inline-flex items-center gap-0.5 rounded-full bg-warning-soft px-1.5 py-0.5 text-[10px] font-bold text-warning">
                  <Flame className="h-2.5 w-2.5" />
                  <span>Chuỗi {recap?.currentStreak}</span>
                </p>
              )}
            </div>
          </div>

          {/* Actions grid: full-width primary CTA when owing + clean 2-col secondary buttons */}
          <div className="mt-3 space-y-2">
            {myDebt > 0 && hasBank && (
              <Button
                className="h-11 w-full justify-center"
                onClick={() => {
                  setShowQrModal(true);
                  trackEvent('view_qr', myMember.id, { source: 'dashboard_me', amount: myDebt });
                }}
              >
                <QrCode className="h-4 w-4" />
                <span>Đóng tiền ngay · {formatVND(myDebt)}</span>
              </Button>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button
                size="sm"
                variant="outline"
                className="relative h-10 w-full justify-center bg-background/80"
                onClick={handleOpenRecap}
              >
                <Sparkles className="h-4 w-4 text-warning" />
                <span>Nhìn lại tháng</span>
                {newBadgesToClaim.length > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-3 w-3">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-warning opacity-75" />
                    <span className="relative inline-flex h-3 w-3 rounded-full bg-warning" />
                  </span>
                )}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-10 w-full justify-center bg-background/80"
                onClick={() => onOpenMember(myMember.id)}
              >
                <span>Chi tiết của tôi</span>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {hasPendingReport && (
            <p className="mt-2.5 flex items-center justify-center gap-1.5 rounded-xl bg-warning-soft/70 px-3 py-1.5 text-[11px] font-medium text-warning">
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span>Đã báo chuyển khoản · đang chờ Admin xác nhận</span>
            </p>
          )}
        </Card>
      )}

      {/* New Badge Celebration / Claim Modal */}
      {myMember && newBadgesToClaim.length > 0 && (
        <Modal
          open={showCelebrateModal && !blockPopups}
          onClose={() => setShowCelebrateModal(false)}
          title="Chúc mừng bạn! 🎉"
          maxWidth="max-w-sm"
        >
          <div className="space-y-4 text-center">
            <div className="relative mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-warning-soft ring-4 ring-warning/20">
              <Award className="h-10 w-10 text-warning animate-bounce" />
            </div>
            <div>
              <p className="text-sm font-bold text-foreground">
                Bạn vừa mở khoá {newBadgesToClaim.length} huy hiệu mới!
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Cảm ơn {myMember.name} đã luôn đồng hành cùng CLB Đập hụt.
              </p>
            </div>
            <div className="space-y-2 text-left">
              {newBadgesToClaim.map((b) => (
                <div
                  key={b.id}
                  className="rounded-xl border border-warning/35 bg-warning-soft/40 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={b.tone}>{b.label}</Badge>
                    <Sparkles className="h-4 w-4 text-warning" />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{b.desc}</p>
                </div>
              ))}
            </div>
            <Button className="h-11 w-full" onClick={handleClaimBadges}>
              <Trophy className="h-4 w-4" />
              <span>Nhận huy hiệu</span>
            </Button>
          </div>
        </Modal>
      )}

      {/* Personal "Nhìn lại tháng" Recap & Badges Modal */}
      {myMember && (
        <Modal
          open={showRecapModal}
          onClose={() => setShowRecapModal(false)}
          title={`Nhìn lại ${recap?.monthLabel || 'tháng này'}`}
          maxWidth="max-w-md"
        >
          {loadingRecap && !recap ? (
            <div className="space-y-3 py-4">
              <div className="h-16 animate-pulse rounded-xl bg-muted/60" />
              <div className="grid grid-cols-2 gap-2.5">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-20 animate-pulse rounded-xl bg-muted/60" />
                ))}
              </div>
            </div>
          ) : recap ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3 rounded-2xl border border-primary/20 bg-accent/40 p-3.5">
                <Avatar name={recap.name} color={recap.avatar_color} size="lg" />
                <div className="min-w-0">
                  <p className="truncate text-base font-bold text-foreground">{recap.name}</p>
                  <p className="text-xs text-muted-foreground">
                    Tổng kết {recap.monthLabel} · {recap.totalActiveMembers} thành viên hoạt động
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-border bg-card p-3">
                  <p className="text-[11px] text-muted-foreground">Buổi đã đánh</p>
                  <p className="mt-0.5 text-xl font-extrabold font-mono text-foreground">{recap.sessionsPlayed}</p>
                  <p className="text-[11px] text-primary">
                    {recap.attendanceRank ? `Hạng #${recap.attendanceRank} chuyên cần` : 'Chưa ra sân tháng này'}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-card p-3">
                  <p className="text-[11px] text-muted-foreground">Đã đóng tháng này</p>
                  <p className="mt-0.5 text-base font-extrabold font-mono text-positive">
                    {formatVND(recap.periodContributed)}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {recap.contribRank ? `Hạng #${recap.contribRank} đóng quỹ` : 'Chưa phát sinh'}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-card p-3">
                  <p className="text-[11px] text-muted-foreground">Khách dẫn theo</p>
                  <p className="mt-0.5 text-xl font-extrabold font-mono text-foreground">{recap.guestsBrought}</p>
                  <p className="text-[11px] text-muted-foreground">lượt giao lưu</p>
                </div>
                <div className="rounded-xl border border-border bg-card p-3">
                  <p className="text-[11px] text-muted-foreground">Lượt vào soi quỹ</p>
                  <p className="mt-0.5 text-xl font-extrabold font-mono text-foreground">{recap.visitsLast30d}</p>
                  <p className="text-[11px] text-muted-foreground">30 ngày gần nhất</p>
                </div>
              </div>

              {/* Streak & Top Buddy fun cards */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-xl border border-warning/35 bg-warning-soft/45 p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-warning">
                    <Flame className="h-4 w-4 shrink-0" />
                    <span>Chuỗi đi đánh liên tiếp</span>
                  </div>
                  {(recap.currentStreak ?? 0) >= 2 ? (
                    <p className="mt-1 text-xl font-extrabold font-mono text-foreground">
                      {recap.currentStreak} <span className="text-xs font-medium text-muted-foreground">buổi</span>
                    </p>
                  ) : (
                    <p className="mt-1 text-base font-bold text-muted-foreground">Chưa có</p>
                  )}
                  <p className="text-[11px] text-muted-foreground">
                    {(recap.bestStreak ?? 0) >= 2 ? (
                      <>Kỷ lục: <span className="font-semibold text-foreground">{recap.bestStreak} buổi</span></>
                    ) : (
                      'Từ 2 buổi liên tiếp mới tính streak'
                    )}
                  </p>
                </div>

                <div className="rounded-xl border border-primary/25 bg-accent/40 p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-accent-foreground">
                    <HeartHandshake className="h-4 w-4 shrink-0" />
                    <span>
                      Đối tác/cặp đôi {recap.topBuddy?.scope === 'month' ? '(tháng)' : '(tổng)'}
                    </span>
                  </div>
                  {recap.topBuddy ? (
                    <div className="mt-1.5 flex items-center gap-2.5">
                      <Avatar name={recap.topBuddy.name} color={recap.topBuddy.avatar_color} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-foreground">{recap.topBuddy.name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          Đánh chung {recap.topBuddy.sharedSessions} buổi
                          {recap.topBuddy.sharedFood > 0 ? ` · Ăn chung ${recap.topBuddy.sharedFood}` : ''}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Ra sân thêm để tìm cạ cứng nhé!
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  <Trophy className="h-3.5 w-3.5 text-warning" /> Huy hiệu của bạn
                </h3>
                {recap.badges.length === 0 ? (
                  <p className="rounded-xl bg-muted/40 py-4 text-center text-xs text-muted-foreground">
                    Ra sân thêm vài buổi nữa để mở khoá huy hiệu nhé!
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {recap.badges.map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <Badge tone={b.tone}>{b.label}</Badge>
                          <p className="mt-1 text-[11px] text-muted-foreground">{b.desc}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Expandable Badge Guide: Tìm hiểu các huy hiệu */}
              {recap.badgeCatalog && recap.badgeCatalog.length > 0 && (
                <div className="rounded-xl border border-border bg-muted/30 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowBadgeGuide((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-foreground hover:bg-muted/60 cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5">
                      <Award className="h-4 w-4 text-primary" />
                      <span>Tìm hiểu các huy hiệu ({recap.badges.length}/{recap.badgeCatalog.length} đã đạt)</span>
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 text-muted-foreground transition-transform duration-200 ${
                        showBadgeGuide ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {showBadgeGuide && (
                    <div className="divide-y divide-border/70 border-t border-border/70 bg-card px-3 py-1">
                      {recap.badgeCatalog.map((item) => (
                        <div key={item.id} className="flex items-start justify-between gap-2.5 py-2.5">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge tone={item.unlocked ? item.tone : 'neutral'}>{item.title}</Badge>
                              {item.unlocked ? (
                                <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-positive">
                                  <Check className="h-3 w-3" /> Đã đạt
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground">
                                  <Lock className="h-2.5 w-2.5" /> Chưa mở
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-foreground/85">{item.howTo}</p>
                            <p className="text-[10px] text-muted-foreground">{item.progress}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </Modal>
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
            <div className="space-y-2">
              <Button className="w-full" onClick={handleSaveQr} disabled={savingQr}>
                <Download className="h-4 w-4" />
                <span>{savingQr ? 'Đang tải QR...' : 'Lưu ảnh QR'}</span>
              </Button>
              <Button
                variant={hasPendingReport ? 'outline' : 'positive'}
                className="w-full"
                onClick={handleReportPayment}
                disabled={reportingPay}
              >
                <Send className="h-4 w-4" />
                <span>
                  {reportingPay
                    ? 'Đang gửi báo...'
                    : hasPendingReport
                      ? 'Đã báo chuyển khoản (Chờ Admin duyệt)'
                      : 'Tôi đã chuyển khoản'}
                </span>
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Admin Queue: Pending Payment Reports */}
      {isAdmin && pendingReports.length > 0 && (
        <Card className="border-warning/40 bg-warning-soft/40 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-foreground">
              <Clock className="h-4 w-4 text-warning" />
              <span>Chờ duyệt chuyển khoản ({pendingReports.length})</span>
            </h2>
          </div>
          <div className="space-y-2">
            {pendingReports.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar name={r.member_name} color={r.avatar_color} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">{r.member_name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      <span className="font-mono font-bold text-positive">{formatVND(r.amount)}</span> ·{' '}
                      {formatDateTime(r.created_at)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="positive"
                    disabled={processingReportId === r.id}
                    onClick={() => handleReviewReport(r, 'approve')}
                  >
                    <Check className="h-3.5 w-3.5" /> Duyệt
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={processingReportId === r.id}
                    onClick={() => handleReviewReport(r, 'reject')}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Auto-generated Wrapped Summary Carousel (Tuần / Tháng / 6T / 12T) */}
      <WrappedSummaryModal
        open={showWrappedModal && !showCelebrateModal && !blockPopups}
        cards={wrappedCards}
        onClose={() => {
          setShowWrappedModal(false);
          setSeenTick((n) => n + 1);
        }}
      />

      {/* Only show prominent banner when there are UNSEEN summaries; seen summaries live in Stats -> Kho lưu trữ */}
      {(() => {
        void seenTick;
        const seenKeys = getSeenSummaryKeys();
        const unseenCards = wrappedCards.filter((c) => !seenKeys.includes(c.key));
        if (unseenCards.length === 0) return null;
        return (
          <button
            type="button"
            onClick={() => setShowWrappedModal(true)}
            className="flex w-full items-center justify-between gap-3 rounded-2xl border border-primary/25 bg-gradient-to-r from-primary/10 via-accent/40 to-warning-soft/50 px-4 py-3 text-left transition-transform active:scale-[0.99] cursor-pointer"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                <Sparkles className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-foreground">
                  Có {unseenCards.length} tóm tắt mới chưa xem
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  Chạm để lướt xem &amp; chia sẻ vào nhóm Đập hụt
                </p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-primary" />
          </button>
        );
      })()}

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
                      {s.status === 'SETTLED'
                        ? s.settlement_version > 1
                          ? `Đã chốt · v${s.settlement_version}`
                          : 'Đã chốt'
                        : 'Nháp'}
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
