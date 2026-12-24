import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  UserPlus,
  ArrowDownLeft,
  ArrowUpRight,
  Users,
  Edit3,
  ChevronRight,
  Download,
  Copy,
  Check,
  QrCode,
  Send,
} from 'lucide-react';
import { api, ApiError } from '../api';
import { getCached, invalidateCache, setCached } from '../cache';
import { getDeviceId, getVisitorIdentity, trackEvent } from '../identity';
import type { BankInfo, Gender, LedgerEntry, Member } from '../types';
import { useAuth } from '../context/AuthContext';
import { formatDate, formatDateTime, formatVND, LEDGER_TYPE_META } from '../format';
import { Amount, BalanceLabel } from '../components/Amount';
import { Avatar, Badge, Button, Card, EmptyState, Field, Input, Modal, Select, useToast } from '../components/ui';

export function MembersPage({
  onQuickLedger,
  externalMemberId,
  onClearExternalMember,
}: {
  onQuickLedger: (type: 'FUND_CONTRIBUTION' | 'MEMBER_REFUND', memberId: number, amount?: number) => void;
  externalMemberId?: number | null;
  onClearExternalMember?: () => void;
}) {
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const cacheKey = isAdmin ? 'members:admin' : 'members:public';
  const cachedMembers = getCached<Member[]>(cacheKey);
  const cachedOverview = getCached<{ bankInfo: BankInfo }>('overview');
  const [members, setMembers] = useState<Member[]>(cachedMembers || []);
  const [bankInfo, setBankInfo] = useState<BankInfo>(cachedOverview?.bankInfo || {});
  const [loading, setLoading] = useState(!cachedMembers);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'ALL' | 'DEBT' | 'CREDIT' | 'EVEN'>('ALL');
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!getCached(cacheKey)) setLoading(true);
    try {
      const [mRes, oRes] = await Promise.all([
        api.get<{ members: Member[] }>(isAdmin ? '/api/admin/members' : '/api/members'),
        api.get<{ bankInfo: BankInfo }>('/api/overview'),
      ]);
      setMembers(mRes.members);
      setBankInfo(oRes.bankInfo || {});
      setCached(cacheKey, mRes.members);
      setCached('overview', oRes);
    } catch (e: any) {
      if (!getCached(cacheKey)) toast(e.message || 'Lỗi tải danh sách thành viên', 'error');
    } finally {
      setLoading(false);
    }
  }, [cacheKey, isAdmin, toast]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (externalMemberId) {
      setSelectedId(externalMemberId);
      onClearExternalMember?.();
    }
  }, [externalMemberId, onClearExternalMember]);

  const filtered = members.filter((m) => {
    const q = search.trim().toLowerCase();
    if (q && !m.name.toLowerCase().includes(q) && !(m.nickname || '').toLowerCase().includes(q)) return false;
    const bal = m.balance || 0;
    if (filter === 'DEBT') return bal < 0;
    if (filter === 'CREDIT') return bal > 0;
    if (filter === 'EVEN') return bal === 0;
    return true;
  });

  const debtTotal = members.reduce((s, m) => s + ((m.balance || 0) < 0 ? -(m.balance || 0) : 0), 0);
  const creditTotal = members.reduce((s, m) => s + ((m.balance || 0) > 0 ? m.balance || 0 : 0), 0);
  const netMemberBalance = creditTotal - debtTotal;

  return (
    <div className="space-y-4">
      {/* Compact Net Summary */}
      <Card className="p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs text-muted-foreground">Tổng hợp công nợ thành viên</p>
            <div className="mt-0.5 flex items-baseline gap-2">
              <Amount value={netMemberBalance} signed colored className="text-lg font-bold" />
              <span className="text-xs text-muted-foreground">
                {netMemberBalance > 0
                  ? '(Quỹ nợ TV)'
                  : netMemberBalance < 0
                    ? '(TV nợ quỹ)'
                    : '(Cân bằng)'}
              </span>
            </div>
          </div>
          <div className="flex gap-3 text-xs">
            <span className="text-negative font-medium">Nợ: <Amount value={-debtTotal} /></span>
            <span className="text-positive font-medium">Dư: <Amount value={creditTotal} signed /></span>
          </div>
        </div>
      </Card>

      {/* Controls */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm thành viên..."
            className="pl-9"
          />
        </div>
        {isAdmin && (
          <Button
            onClick={() => {
              setEditing(null);
              setShowAdd(true);
            }}
          >
            <UserPlus className="h-4 w-4" /> Thêm thành viên
          </Button>
        )}
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {[
          { id: 'ALL', label: `Tất cả (${members.length})` },
          { id: 'DEBT', label: `Còn nợ (${members.filter((m) => (m.balance || 0) < 0).length})` },
          { id: 'CREDIT', label: `Quỹ nợ (${members.filter((m) => (m.balance || 0) > 0).length})` },
          { id: 'EVEN', label: `Cân bằng (${members.filter((m) => (m.balance || 0) === 0).length})` },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setFilter(t.id as any)}
            className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium cursor-pointer ${filter === t.id
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-muted-foreground hover:text-foreground'
              }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-2.5">
          {[1, 2, 3, 4].map((i) => (
            <Card key={i} className="h-18 animate-pulse bg-muted/50" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="Không tìm thấy thành viên"
          description={isAdmin ? 'Thêm thành viên cố định của nhóm để bắt đầu điểm danh và theo dõi công nợ.' : undefined}
          action={
            isAdmin && members.length === 0 ? (
              <Button size="sm" onClick={() => setShowAdd(true)}>
                <UserPlus className="h-4 w-4" /> Thêm thành viên đầu tiên
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-2.5">
          {filtered.map((m) => {
            const bal = m.balance || 0;
            return (
              <Card
                key={m.id}
                onClick={() => setSelectedId(m.id)}
                className={`cursor-pointer p-3.5 transition-colors hover:border-primary/40 ${!m.is_active ? 'opacity-60' : ''
                  }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={m.name} color={m.avatar_color} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-semibold text-foreground">{m.name}</p>
                        {!m.is_active && <Badge tone="neutral">Ngưng</Badge>}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {m.gender === 'MALE' ? 'Nam' : 'Nữ'}
                        {m.created_at ? ` · Gia nhập ${formatDate(m.created_at)}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <div className="text-right">
                      <Amount value={bal} signed colored className="block text-sm font-bold" />
                      <BalanceLabel balance={bal} />
                    </div>
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <MemberFormModal
        open={showAdd}
        onClose={() => setShowAdd(false)}
        editing={editing}
        onSaved={() => {
          setShowAdd(false);
          load();
        }}
      />

      {selectedId && (
        <MemberDetailModal
          memberId={selectedId}
          initialMember={members.find((m) => m.id === selectedId) || null}
          bankInfo={bankInfo}
          onClose={() => setSelectedId(null)}
          onEdit={(m) => {
            setSelectedId(null);
            setEditing(m);
            setShowAdd(true);
          }}
          onQuickLedger={(type, amount) => {
            const id = selectedId;
            setSelectedId(null);
            onQuickLedger(type, id, amount);
          }}
        />
      )}
    </div>
  );
}

function MemberFormModal({
  open,
  onClose,
  editing,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  editing: Member | null;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [gender, setGender] = useState<Gender>('MALE');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setGender(editing.gender);
      setIsActive(Boolean(editing.is_active));
    } else {
      setName('');
      setGender('MALE');
      setIsActive(true);
    }
  }, [open, editing]);

  const submit = async (e: React.FormEvent, confirmDuplicate = false) => {
    e.preventDefault();
    setSaving(true);
    toast('Đang lưu thành viên...', 'info');
    try {
      const payload = {
        name: name.trim(),
        gender,
        is_active: isActive,
        confirmDuplicate,
      };
      if (editing) {
        await api.put(`/api/admin/members/${editing.id}`, payload);
        toast('Đã cập nhật hồ sơ thành viên', 'success');
      } else {
        await api.post('/api/admin/members', payload);
        toast('Đã thêm thành viên mới', 'success');
      }
      invalidateCache('members:');
      invalidateCache('overview');
      onSaved();
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 409 && err.data?.duplicate) {
        if (window.confirm(err.message)) {
          return submit(e, true);
        }
      } else {
        toast(err.message || 'Không thể lưu thành viên', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={editing ? 'Sửa thành viên' : 'Thêm thành viên mới'}>
      <form onSubmit={(e) => submit(e)} className="space-y-4">
        <Field label="Họ và tên">
          <Input value={name} onChange={(e) => setName(e.target.value)} required placeholder="VD: Nguyễn Văn A" />
        </Field>
        <Field label="Giới tính" hint="Dùng để tính Nam x2 tiền cầu. Ngày gia nhập tự động lưu hôm nay.">
          <Select value={gender} onChange={(e) => setGender(e.target.value as Gender)}>
            <option value="MALE">Nam</option>
            <option value="FEMALE">Nữ</option>
          </Select>
        </Field>
        {editing && (
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 accent-primary"
            />
            <span>Đang hoạt động (bỏ chọn nếu ngưng tham gia — lịch sử vẫn giữ nguyên)</span>
          </label>
        )}
        <div className="flex gap-2 pt-2">
          <Button type="button" variant="outline" className="flex-1" onClick={onClose}>
            Hủy
          </Button>
          <Button type="submit" className="flex-1" disabled={saving}>
            {saving ? 'Đang lưu...' : 'Lưu'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function MemberDetailModal({
  memberId,
  initialMember,
  bankInfo,
  onClose,
  onEdit,
  onQuickLedger,
}: {
  memberId: number;
  initialMember: Member | null;
  bankInfo: BankInfo;
  onClose: () => void;
  onEdit: (m: Member) => void;
  onQuickLedger: (type: 'FUND_CONTRIBUTION' | 'MEMBER_REFUND', amount?: number) => void;
}) {
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const memberCacheKey = `member:${memberId}`;
  const [data, setData] = useState<{ member: Member; ledger: LedgerEntry[] } | null>(() => {
    const cached = getCached<{ member: Member; ledger: LedgerEntry[] }>(memberCacheKey);
    if (cached) return cached;
    if (initialMember) return { member: initialMember, ledger: [] };
    return null;
  });
  const [historyLoading, setHistoryLoading] = useState(!getCached(memberCacheKey));
  const [copied, setCopied] = useState<string | null>(null);
  const [savingQr, setSavingQr] = useState(false);
  const [reportingPay, setReportingPay] = useState(false);
  const [reportedPay, setReportedPay] = useState(false);

  useEffect(() => {
    const cached = getCached<{ member: Member; ledger: LedgerEntry[] }>(memberCacheKey);
    if (cached) {
      setData(cached);
      setHistoryLoading(false);
    } else if (initialMember) {
      setData({ member: initialMember, ledger: [] });
      setHistoryLoading(true);
    }
    api
      .get<{ member: Member; ledger: LedgerEntry[] }>(`/api/members/${memberId}`)
      .then((res) => {
        setData(res);
        setCached(memberCacheKey, res);
      })
      .catch(() => {})
      .finally(() => setHistoryLoading(false));
  }, [memberId, memberCacheKey, initialMember]);

  if (!data) {
    return (
      <Modal open onClose={onClose} title="Hồ sơ thành viên">
        <div className="py-10 text-center text-sm text-muted-foreground">Đang tải...</div>
      </Modal>
    );
  }

  const { member, ledger } = data;
  const isSelf = getVisitorIdentity()?.memberId === member.id;
  const bal = member.balance || 0;
  const hasBank = Boolean(bankInfo.bank_bin && bankInfo.account_number);
  const absAmount = Math.max(0, Math.round(Math.abs(bal)));
  const cleanName = member.name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .trim();
  const transferContent = `${bankInfo.transfer_prefix || 'QCL'} ${cleanName}`.trim();
  const qrUrl = hasBank
    ? `https://img.vietqr.io/image/${encodeURIComponent(bankInfo.bank_bin!)}-${encodeURIComponent(
        bankInfo.account_number!
      )}-compact2.png?amount=${absAmount}&addInfo=${encodeURIComponent(transferContent)}${
        bankInfo.account_name ? `&accountName=${encodeURIComponent(bankInfo.account_name)}` : ''
      }`
    : '';

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      toast(`Đã sao chép ${label}`, 'success');
      setTimeout(() => setCopied(null), 1500);
    } catch {
      toast('Không sao chép được', 'error');
    }
  };

  const handleSaveQr = async () => {
    if (!qrUrl) return;
    setSavingQr(true);
    try {
      const resp = await fetch(qrUrl);
      const blob = await resp.blob();
      const fileName = `vietqr-${cleanName.toLowerCase().replace(/\s+/g, '-') || member.id}.png`;
      const file = new File([blob], fileName, { type: blob.type || 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `QR đóng quỹ - ${member.name}` });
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

  const handleReportPayment = async () => {
    if (!isSelf || absAmount <= 0) return;
    setReportingPay(true);
    try {
      const res = await api.post<{ ok: boolean; duplicate?: boolean }>('/api/payment-reports', {
        memberId: member.id,
        amount: absAmount,
        deviceId: getDeviceId(),
      });
      setReportedPay(true);
      trackEvent('report_payment', member.id, { amount: absAmount, source: 'members_modal' });
      toast(
        res.duplicate
          ? 'Bạn đã gửi báo chuyển khoản trước đó rồi, Admin đang kiểm tra nhé!'
          : 'Đã báo chuyển khoản! Chờ Admin duyệt để cập nhật số dư.',
        'success'
      );
    } catch (e: any) {
      toast(e?.message || 'Không gửi được báo chuyển khoản.', 'error');
    } finally {
      setReportingPay(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={member.name}
      subtitle={`${member.gender === 'MALE' ? 'Nam' : 'Nữ'} · Gia nhập ${formatDate(member.created_at)} · ${member.settledSessionsCount || 0} buổi`}
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between rounded-xl border border-border bg-muted/40 p-4">
          <div className="flex items-center gap-3">
            <Avatar name={member.name} color={member.avatar_color} size="lg" />
            <div>
              <p className="text-xs text-muted-foreground">Số dư hiện tại</p>
              <Amount value={bal} signed colored className="text-2xl font-bold" />
              <div className="mt-0.5"><BalanceLabel balance={bal} /></div>
            </div>
          </div>
          {isAdmin && (
            <Button variant="ghost" size="icon" onClick={() => onEdit(member)} aria-label="Sửa">
              <Edit3 className="h-4 w-4" />
            </Button>
          )}
        </div>

        {/* Auto-show QR directly when member owes money (bal < 0) */}
        {bal < 0 && (
          <div className="space-y-3 rounded-xl border border-primary/25 bg-muted/30 p-3.5">
            {!hasBank ? (
              <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
                <QrCode className="h-5 w-5 shrink-0" />
                <span>Admin chưa cấu hình tài khoản ngân hàng trong Cài đặt để hiện mã VietQR.</span>
              </div>
            ) : (
              <>
                <div className="flex flex-col items-center rounded-xl border border-border bg-white p-3">
                  <img src={qrUrl} alt="Mã VietQR chuyển khoản" className="w-full max-w-[230px] rounded-lg" />
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">STK ({bankInfo.bank_name || bankInfo.bank_bin})</span>
                    <button
                      onClick={() => copyText('STK', bankInfo.account_number!)}
                      className="inline-flex items-center gap-1 font-mono font-semibold text-primary cursor-pointer"
                    >
                      {bankInfo.account_number}
                      {copied === 'STK' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Số tiền</span>
                    <button
                      onClick={() => copyText('số tiền', String(absAmount))}
                      className="inline-flex items-center gap-1 font-mono font-bold text-negative cursor-pointer"
                    >
                      {formatVND(absAmount)}
                      {copied === 'số tiền' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Nội dung</span>
                    <button
                      onClick={() => copyText('nội dung', transferContent)}
                      className="inline-flex items-center gap-1 font-mono font-semibold text-foreground cursor-pointer"
                    >
                      {transferContent}
                      {copied === 'nội dung' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                <Button variant="outline" className="w-full" onClick={handleSaveQr} disabled={savingQr}>
                  <Download className="h-4 w-4" /> {savingQr ? 'Đang tải QR...' : 'Lưu QR'}
                </Button>
                {isSelf && (
                  <Button
                    variant={reportedPay ? 'outline' : 'positive'}
                    className="w-full"
                    onClick={handleReportPayment}
                    disabled={reportingPay}
                  >
                    <Send className="h-4 w-4" />{' '}
                    {reportingPay
                      ? 'Đang gửi báo...'
                      : reportedPay
                        ? 'Đã báo chuyển khoản (Chờ duyệt)'
                        : 'Tôi đã chuyển khoản'}
                  </Button>
                )}
              </>
            )}
          </div>
        )}

        {isAdmin && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant={bal < 0 ? 'outline' : 'primary'}
              className="flex-1"
              onClick={() => onQuickLedger('FUND_CONTRIBUTION', bal < 0 ? -bal : undefined)}
            >
              <ArrowDownLeft className="h-4 w-4 text-positive" /> Ghi thu tiền
            </Button>
            {bal > 0 && (
              <Button variant="outline" className="flex-1" onClick={() => onQuickLedger('MEMBER_REFUND', bal)}>
                <ArrowUpRight className="h-4 w-4 text-warning" /> Hoàn tiền
              </Button>
            )}
          </div>
        )}

        <div>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Lịch sử giao dịch tài khoản ({ledger.length})
          </h4>
          {historyLoading && ledger.length === 0 ? (
            <p className="rounded-lg bg-muted/40 py-6 text-center text-xs text-muted-foreground">
              Đang đồng bộ lịch sử...
            </p>
          ) : ledger.length === 0 ? (
            <p className="rounded-lg bg-muted/40 py-6 text-center text-xs text-muted-foreground">
              Chưa có phát sinh nào.
            </p>
          ) : (
            <div className="divide-y divide-border rounded-xl border border-border">
              {ledger.map((l) => {
                const meta = LEDGER_TYPE_META[l.entry_type] || { short: l.entry_type, tone: 'neutral' };
                return (
                  <div key={l.id} className="flex items-start justify-between gap-2 p-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={meta.tone}>{meta.short}</Badge>
                        <span className="font-mono text-[10px] text-muted-foreground">{formatDateTime(l.occurred_at)}</span>
                      </div>
                      <p className="mt-1 text-foreground">{l.description}</p>
                    </div>
                    <Amount value={l.member_balance_delta} signed colored className="shrink-0 text-sm font-bold" />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
