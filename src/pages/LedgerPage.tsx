import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  RotateCcw,
  Wallet,
  BookOpenText,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronRight,
  ChevronLeft,
  Users,
} from 'lucide-react';
import { api, ApiError } from '../api';
import { getCached, invalidateCache, setCached } from '../cache';
import type { LedgerEntry, LedgerEntryType, Member } from '../types';
import { useAuth } from '../context/AuthContext';
import { formatDateTime, formatVND, genIdempotencyKey, LEDGER_TYPE_META } from '../format';
import { Amount } from '../components/Amount';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, MoneyInput, Select, Textarea, useToast } from '../components/ui';

type SimpleKind = 'THU' | 'CHI';

/** Split a description like "Cầu lông Chủ Nhật · Quỹ chi: Tiền sân" into clean parts */
function parseLedgerDisplay(entry: LedgerEntry): { title: string; subtitle: string } {
  const desc = String(entry.description || '').trim();
  const dotIdx = desc.indexOf(' · ');
  if (dotIdx !== -1) {
    const part1 = desc.slice(0, dotIdx).trim();
    const part2 = desc.slice(dotIdx + 3).replace(/^(Quỹ chi:|Ứng tiền:)\s*/i, '').trim();
    return {
      title: part2 || desc,
      subtitle: part1,
    };
  }
  return {
    title: desc,
    subtitle: entry.member_name ? `Thành viên: ${entry.member_name}` : 'Giao dịch quỹ',
  };
}

const PAGE_SIZE = 10;

export function LedgerPage({
  quickAction,
  onClearQuickAction,
}: {
  quickAction?: { type: 'FUND_CONTRIBUTION' | 'MEMBER_REFUND'; memberId?: number; amount?: number } | null;
  onClearQuickAction?: () => void;
}) {
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const cachedLedger = getCached<any>('ledger:default');
  const cachedMembers = getCached<Member[]>('members:public');
  const [entries, setEntries] = useState<LedgerEntry[]>(cachedLedger?.entries || []);
  const [members, setMembers] = useState<Member[]>(cachedMembers || []);
  const [total, setTotal] = useState(cachedLedger?.total || 0);
  const [summary, setSummary] = useState(
    cachedLedger
      ? {
          fundCashBalance: cachedLedger.fundCashBalance,
          totalReceivable: cachedLedger.totalReceivable,
          totalPayable: cachedLedger.totalPayable,
          netFundEquity: cachedLedger.netFundEquity,
        }
      : { fundCashBalance: 0, totalReceivable: 0, totalPayable: 0, netFundEquity: 0 }
  );
  const [groupFilter, setGroupFilter] = useState<'' | 'THU' | 'CHI'>('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(!cachedLedger);

  const [showModal, setShowModal] = useState(false);
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [presetKind, setPresetKind] = useState<SimpleKind>('THU');
  const [presetMemberId, setPresetMemberId] = useState<number | undefined>();
  const [presetAmount, setPresetAmount] = useState<number | undefined>();
  const [selectedEntry, setSelectedEntry] = useState<LedgerEntry | null>(null);
  const [reversing, setReversing] = useState<LedgerEntry | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const load = useCallback(async () => {
    const isDefault = page === 1 && !groupFilter && !q.trim();
    const pageCacheKey = `ledger:p${page}:${groupFilter}:${q.trim()}`;
    const localHit = isDefault ? getCached<any>('ledger:default') : getCached<any>(pageCacheKey);
    if (localHit) {
      setEntries(localHit.entries);
      setTotal(localHit.total);
    } else {
      setLoading(true);
    }
    try {
      const params = new URLSearchParams();
      if (groupFilter) params.set('group', groupFilter);
      if (q.trim()) params.set('q', q.trim());
      params.set('limit', String(PAGE_SIZE));
      params.set('offset', String((page - 1) * PAGE_SIZE));

      const [lRes, mRes] = await Promise.all([
        api.get(`/api/ledger?${params.toString()}`),
        api.get<{ members: Member[] }>('/api/members'),
      ]);
      setEntries(lRes.entries);
      setTotal(lRes.total);
      setSummary({
        fundCashBalance: lRes.fundCashBalance,
        totalReceivable: lRes.totalReceivable,
        totalPayable: lRes.totalPayable,
        netFundEquity: lRes.netFundEquity,
      });
      setMembers(mRes.members);
      setCached(isDefault ? 'ledger:default' : pageCacheKey, lRes);
      setCached('members:public', mRes.members);
    } catch (e: any) {
      if (!localHit) toast(e.message || 'Lỗi tải sổ quỹ', 'error');
    } finally {
      setLoading(false);
    }
  }, [page, groupFilter, q, toast]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (quickAction && isAdmin) {
      setPresetKind(quickAction.type === 'MEMBER_REFUND' ? 'CHI' : 'THU');
      setPresetMemberId(quickAction.memberId);
      setPresetAmount(quickAction.amount);
      setShowModal(true);
      onClearQuickAction?.();
    }
  }, [quickAction, isAdmin, onClearQuickAction]);

  const handleReverse = async () => {
    if (!reversing) return;
    if (reverseReason.trim().length < 3) {
      toast('Vui lòng nhập lý do hoàn tác', 'error');
      return;
    }
    toast('Đang hoàn tác giao dịch...', 'info');
    try {
      await api.post(`/api/admin/ledger/${reversing.id}/reverse`, { reason: reverseReason.trim() });
      invalidateCache();
      toast('Đã tạo bút toán hoàn tác (lịch sử gốc vẫn giữ nguyên)', 'success');
      setReversing(null);
      setSelectedEntry(null);
      setReverseReason('');
      load();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      {/* Compact Fund Cash Summary */}
      <div className="grid grid-cols-2 gap-3">
        <Card className="border-primary/25 bg-accent/30 p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-accent-foreground">
            <Wallet className="h-3.5 w-3.5" /> Tiền thực tế quỹ
          </div>
          <Amount value={summary.fundCashBalance} colored={summary.fundCashBalance < 0} className="mt-1 block text-lg font-bold" />
        </Card>
        <Card className="p-3.5">
          <p className="text-xs text-muted-foreground">Tài sản ròng quỹ</p>
          <Amount value={summary.netFundEquity} colored={summary.netFundEquity < 0} className="mt-1 block text-lg font-bold" />
        </Card>
      </div>

      {/* Simple Thu / Chi / Batch buttons for Admin */}
      {isAdmin && (
        <div className="grid grid-cols-3 gap-2 sm:flex">
          <Button
            variant="positive"
            onClick={() => {
              setPresetKind('THU');
              setPresetMemberId(undefined);
              setPresetAmount(undefined);
              setShowModal(true);
            }}
            className="px-2.5 text-xs sm:px-4 sm:text-sm"
          >
            <ArrowDownLeft className="h-4 w-4 shrink-0" /> Ghi Thu
          </Button>
          <Button
            variant="outline"
            onClick={() => setShowBatchModal(true)}
            className="px-2.5 text-xs sm:px-4 sm:text-sm"
          >
            <Users className="h-4 w-4 shrink-0 text-primary" /> Thu hàng loạt
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              setPresetKind('CHI');
              setPresetMemberId(undefined);
              setPresetAmount(undefined);
              setShowModal(true);
            }}
            className="px-2.5 text-xs sm:px-4 sm:text-sm"
          >
            <ArrowUpRight className="h-4 w-4 shrink-0" /> Ghi Chi
          </Button>
        </div>
      )}

      {/* Clean Search + Thu/Chi Filter */}
      <Card className="p-3 space-y-2.5">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="Tìm khoản thu, chi..."
              className="pl-9"
            />
          </div>
          <div className="flex rounded-lg border border-border bg-muted/60 p-1">
            {[
              { id: '', label: 'Tất cả' },
              { id: 'THU', label: 'Thu' },
              { id: 'CHI', label: 'Chi' },
            ].map((item) => (
              <button
                key={item.id || 'all'}
                onClick={() => {
                  setGroupFilter(item.id as '' | 'THU' | 'CHI');
                  setPage(1);
                }}
                className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  groupFilter === item.id ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Bấm vào từng dòng để xem chi tiết</span>
          <span>{total} giao dịch</span>
        </div>
      </Card>

      {/* Clean, concise Ledger List */}
      {loading ? (
        <Card className="h-48 animate-pulse bg-muted/50" />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={<BookOpenText className="h-6 w-6" />}
          title="Chưa có giao dịch sổ quỹ"
          description="Sổ quỹ chỉ hiển thị các khoản Thu / Chi của quỹ. Chi tiết từng người xem tại tab Thành viên."
        />
      ) : (
        <Card className="divide-y divide-border overflow-hidden">
          {entries.map((entry) => {
            const meta = LEDGER_TYPE_META[entry.entry_type] || { short: entry.entry_type, tone: 'neutral' };
            const parsed = parseLedgerDisplay(entry);
            const cashSign = entry.fund_cash_delta > 0 ? '+' : entry.fund_cash_delta < 0 ? '-' : '';
            const cashColor =
              entry.fund_cash_delta > 0
                ? 'text-positive'
                : entry.fund_cash_delta < 0
                ? 'text-negative'
                : 'text-foreground';

            return (
              <button
                key={entry.id}
                onClick={() => setSelectedEntry(entry)}
                className="flex w-full items-center justify-between gap-3 p-3.5 text-left transition-colors hover:bg-muted/30 cursor-pointer"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <Badge tone={meta.tone}>{meta.short}</Badge>
                    <span className="truncate text-sm font-semibold text-foreground">{parsed.title}</span>
                    {entry.reversed_by_id && <Badge tone="negative">Đã hoàn tác</Badge>}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {parsed.subtitle} · {formatDateTime(entry.occurred_at)}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <div className="text-right">
                    <span className={`font-mono text-sm font-bold tabular-nums ${cashColor}`}>
                      {cashSign}
                      <Amount value={entry.amount} />
                    </span>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </div>
              </button>
            );
          })}
        </Card>
      )}

      {/* Pagination (10 rows / page) */}
      {total > PAGE_SIZE && (
        <div className="flex items-center justify-between gap-2 pt-1">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft className="h-4 w-4" /> Trước
          </Button>
          <span className="text-xs font-medium text-muted-foreground">
            Trang <strong className="text-foreground">{page}</strong> / {totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            Sau <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Detail Modal when tapping any ledger row */}
      <Modal
        open={Boolean(selectedEntry)}
        onClose={() => setSelectedEntry(null)}
        title="Chi tiết giao dịch"
      >
        {selectedEntry && (() => {
          const meta = LEDGER_TYPE_META[selectedEntry.entry_type] || { label: selectedEntry.entry_type, short: selectedEntry.entry_type, tone: 'neutral' };
          const parsed = parseLedgerDisplay(selectedEntry);
          const canReverse =
            isAdmin &&
            selectedEntry.entry_type !== 'REVERSAL' &&
            !selectedEntry.session_id &&
            !selectedEntry.reversed_by_id;

          return (
            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-muted/40 p-4 space-y-2.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Loại giao dịch</span>
                  <Badge tone={meta.tone}>{meta.label}</Badge>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Nội dung</span>
                  <span className="font-semibold text-foreground text-right">{parsed.title}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Nguồn / Buổi</span>
                  <span className="text-foreground text-right">{parsed.subtitle}</span>
                </div>
                {selectedEntry.member_name && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Thành viên</span>
                    <span className="font-medium text-foreground">{selectedEntry.member_name}</span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Số tiền</span>
                  <Amount value={selectedEntry.amount} className="text-base font-bold text-foreground" />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Tác động quỹ thực tế</span>
                  <Amount value={selectedEntry.fund_cash_delta} signed colored className="font-semibold" />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Hình thức</span>
                  <span className="text-foreground">
                    {selectedEntry.payment_method === 'TRANSFER'
                      ? 'Chuyển khoản'
                      : selectedEntry.payment_method === 'CASH'
                      ? 'Tiền mặt'
                      : 'Nội bộ'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Thời gian</span>
                  <span className="text-foreground">{formatDateTime(selectedEntry.occurred_at)}</span>
                </div>
                {selectedEntry.reference_code && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Mã tham chiếu</span>
                    <span className="font-mono text-xs text-foreground">{selectedEntry.reference_code}</span>
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                <Button variant="outline" className="flex-1" onClick={() => setSelectedEntry(null)}>
                  Đóng
                </Button>
                {canReverse && (
                  <Button
                    variant="destructive"
                    className="flex-1"
                    onClick={() => {
                      setReversing(selectedEntry);
                      setReverseReason('');
                    }}
                  >
                    <RotateCcw className="h-4 w-4" /> Hoàn tác GD
                  </Button>
                )}
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Simple Thu / Chi Modal */}
      <CreateLedgerModal
        open={showModal}
        onClose={() => setShowModal(false)}
        members={members}
        presetKind={presetKind}
        presetMemberId={presetMemberId}
        presetAmount={presetAmount}
        onOptimisticSave={(optimisticEntry) => {
          setShowModal(false);
          setEntries((prev) => [optimisticEntry, ...prev].slice(0, PAGE_SIZE));
          setTotal((t: number) => t + 1);
          setSummary((prev) => ({
            ...prev,
            fundCashBalance: prev.fundCashBalance + optimisticEntry.fund_cash_delta,
            netFundEquity: prev.netFundEquity + (optimisticEntry.fund_cash_delta - optimisticEntry.member_balance_delta),
          }));
          if (optimisticEntry.member_id && optimisticEntry.member_balance_delta !== 0) {
            setMembers((prev) =>
              prev.map((m) =>
                m.id === optimisticEntry.member_id
                  ? { ...m, balance: (m.balance ?? 0) + optimisticEntry.member_balance_delta }
                  : m
              )
            );
          }
        }}
        onSaved={() => {
          invalidateCache();
          load();
        }}
        onError={() => {
          load();
        }}
      />

      <BatchContributionModal
        open={showBatchModal}
        onClose={() => setShowBatchModal(false)}
        members={members}
        onOptimisticSave={(memberIds, amountPer, desc, method) => {
          setShowBatchModal(false);
          const nowIso = new Date().toISOString();
          const newEntries: LedgerEntry[] = memberIds.map((mId, idx) => ({
            id: -Date.now() - idx,
            code: '...',
            entry_type: 'FUND_CONTRIBUTION',
            member_id: mId,
            member_name: members.find((m) => m.id === mId)?.name || '',
            amount: amountPer,
            fund_cash_delta: amountPer,
            member_balance_delta: amountPer,
            payment_method: method,
            description: desc,
            occurred_at: nowIso,
            created_at: nowIso,
          }));
          setEntries((prev) => [...newEntries, ...prev].slice(0, PAGE_SIZE));
          setTotal((t: number) => t + memberIds.length);
          const totalDelta = memberIds.length * amountPer;
          setSummary((prev) => ({
            ...prev,
            fundCashBalance: prev.fundCashBalance + totalDelta,
          }));
          setMembers((prev) =>
            prev.map((m) =>
              memberIds.includes(m.id) ? { ...m, balance: (m.balance ?? 0) + amountPer } : m
            )
          );
        }}
        onSaved={() => {
          invalidateCache();
          load();
        }}
        onError={() => {
          load();
        }}
      />

      {/* Reverse Entry Modal */}
      <Modal
        open={Boolean(reversing)}
        onClose={() => setReversing(null)}
        title="Hoàn tác giao dịch"
        subtitle="Giao dịch gốc không bị xóa. Hệ thống tạo 1 giao dịch đối ứng để giữ minh bạch."
      >
        {reversing && (
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-muted/40 p-3 text-xs space-y-1">
              <p className="font-medium text-foreground">{reversing.description}</p>
              <p>Số tiền: <Amount value={reversing.amount} className="font-bold" /></p>
            </div>
            <Field label="Lý do hoàn tác (bắt buộc)">
              <Textarea
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="VD: Ghi nhầm người đóng tiền..."
              />
            </Field>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setReversing(null)}>Hủy</Button>
              <Button variant="destructive" className="flex-1" onClick={handleReverse}>
                Xác nhận hoàn tác
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function CreateLedgerModal({
  open,
  onClose,
  members,
  presetKind,
  presetMemberId,
  presetAmount,
  onOptimisticSave,
  onSaved,
  onError,
}: {
  open: boolean;
  onClose: () => void;
  members: Member[];
  presetKind: SimpleKind;
  presetMemberId?: number;
  presetAmount?: number;
  onOptimisticSave: (entry: LedgerEntry) => void;
  onSaved: () => void;
  onError: () => void;
}) {
  const { toast } = useToast();
  const [kind, setKind] = useState<SimpleKind>('THU');
  const [memberId, setMemberId] = useState('');
  const [amount, setAmount] = useState('');
  const [isAdvance, setIsAdvance] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'TRANSFER'>('TRANSFER');
  const [referenceCode, setReferenceCode] = useState('');
  const [description, setDescription] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setKind(presetKind);
    setMemberId(presetMemberId ? String(presetMemberId) : members[0] ? String(members[0].id) : '');
    setAmount(presetAmount ? String(presetAmount) : '');
    setIsAdvance(false);
    setPaymentMethod('TRANSFER');
    setReferenceCode('');
    setDescription('Nộp Quỹ');
    setIdempotencyKey(genIdempotencyKey());
  }, [open, presetKind, presetMemberId, presetAmount, members]);

  const selectedMember = members.find((m) => String(m.id) === memberId);

  const resolveEntryType = (): LedgerEntryType => {
    if (kind === 'THU') {
      return memberId ? 'FUND_CONTRIBUTION' : 'FUND_INCOME_OTHER';
    }
    if (memberId) {
      return isAdvance ? 'MEMBER_ADVANCE' : 'MEMBER_REFUND';
    }
    return 'FUND_DIRECT_EXPENSE';
  };

  const submit = (e: React.FormEvent, confirmDuplicate = false) => {
    e.preventDefault();
    const cleaned = amount.replace(/[^\d]/g, '');
    const intAmount = Math.round(Number(cleaned));
    if (!Number.isFinite(intAmount) || intAmount <= 0) {
      return toast('Số tiền phải lớn hơn 0', 'error');
    }
    const entryType = resolveEntryType();
    const mId = memberId ? Number(memberId) : null;
    const method = entryType === 'MEMBER_ADVANCE' ? 'INTERNAL' : paymentMethod;
    const finalDesc = description.trim() || (kind === 'THU' ? 'Nộp Quỹ' : 'Chi quỹ');

    let fundCashDelta = 0;
    let memberBalanceDelta = 0;
    if (entryType === 'FUND_CONTRIBUTION') {
      fundCashDelta = intAmount;
      memberBalanceDelta = intAmount;
    } else if (entryType === 'MEMBER_REFUND') {
      fundCashDelta = -intAmount;
      memberBalanceDelta = -intAmount;
    } else if (entryType === 'MEMBER_ADVANCE') {
      fundCashDelta = 0;
      memberBalanceDelta = intAmount;
    } else if (entryType === 'FUND_DIRECT_EXPENSE') {
      fundCashDelta = -intAmount;
    } else if (entryType === 'FUND_INCOME_OTHER') {
      fundCashDelta = intAmount;
    }

    const nowIso = new Date().toISOString();
    const optimisticEntry: LedgerEntry = {
      id: -Date.now(),
      code: '...',
      entry_type: entryType,
      member_id: mId,
      member_name: mId ? members.find((m) => m.id === mId)?.name || '' : null,
      amount: intAmount,
      fund_cash_delta: fundCashDelta,
      member_balance_delta: memberBalanceDelta,
      payment_method: method,
      reference_code: referenceCode.trim() || null,
      description: finalDesc,
      occurred_at: nowIso,
      created_at: nowIso,
    };

    const payload: Record<string, any> = {
      entry_type: entryType,
      member_id: mId,
      amount: intAmount,
      payment_method: method,
      reference_code: referenceCode.trim() || null,
      description: finalDesc,
      idempotency_key: idempotencyKey,
      confirm_duplicate: confirmDuplicate,
    };

    // Instant 0ms close + optimistic UI; sync to Turso in background
    onOptimisticSave(optimisticEntry);
    toast(kind === 'THU' ? 'Đã ghi khoản Thu (đang đồng bộ...)' : 'Đã ghi khoản Chi (đang đồng bộ...)', 'info');

    api
      .post('/api/admin/ledger', payload)
      .then((res) => {
        if (res.warnings?.length) {
          toast(res.warnings[0], 'info');
        } else {
          toast(kind === 'THU' ? 'Đã lưu khoản Thu vào sổ quỹ!' : 'Đã lưu khoản Chi vào sổ quỹ!', 'success');
        }
        onSaved();
      })
      .catch((err: any) => {
        if (err instanceof ApiError && err.status === 409 && err.data?.duplicate) {
          if (window.confirm(err.message)) {
            return submit(e, true);
          }
        } else {
          toast(err.message || 'Không ghi nhận được giao dịch', 'error');
        }
        onError();
      });
  };

  return (
    <Modal open={open} onClose={onClose} title="Ghi Thu / Chi">
      <form onSubmit={(e) => submit(e)} className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setKind('THU');
              setIsAdvance(false);
            }}
            className={`flex h-12 items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition-colors cursor-pointer ${
              kind === 'THU'
                ? 'border-positive bg-positive-soft text-positive'
                : 'border-border bg-card text-muted-foreground hover:bg-muted'
            }`}
          >
            <ArrowDownLeft className="h-4 w-4" /> Thu
          </button>
          <button
            type="button"
            onClick={() => setKind('CHI')}
            className={`flex h-12 items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition-colors cursor-pointer ${
              kind === 'CHI'
                ? 'border-negative bg-negative-soft text-negative'
                : 'border-border bg-card text-muted-foreground hover:bg-muted'
            }`}
          >
            <ArrowUpRight className="h-4 w-4" /> Chi
          </button>
        </div>

        <Field
          label={kind === 'THU' ? 'Thành viên đóng tiền' : 'Liên quan thành viên'}
          hint={
            selectedMember
              ? `Số dư hiện tại: ${(selectedMember.balance || 0) > 0 ? '+' : ''}${(selectedMember.balance || 0).toLocaleString('vi-VN')}₫`
              : kind === 'THU'
              ? 'Khoản thu chung của quỹ.'
              : 'Khoản chi trực tiếp từ quỹ.'
          }
        >
          <Select value={memberId} onChange={(e) => setMemberId(e.target.value)}>
            {members.map((m) => {
              const bal = m.balance ?? m.current_balance ?? 0;
              return (
                <option key={m.id} value={m.id}>
                  {m.name} - {bal > 0 ? '+' : ''}
                  {bal.toLocaleString('vi-VN')}₫
                </option>
              );
            })}
            <option value="">{kind === 'THU' ? 'Thu chung (không gắn TV)' : 'Chi chung từ quỹ'}</option>
          </Select>
        </Field>

        {kind === 'CHI' && memberId && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-muted/40 p-3 text-xs">
            <input
              type="checkbox"
              checked={isAdvance}
              onChange={(e) => setIsAdvance(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-primary"
            />
            <div>
              <p className="font-medium text-foreground">Thành viên tự ứng tiền mua đồ (chưa rút tiền quỹ)</p>
              <p className="text-muted-foreground">Bỏ chọn nếu Admin đang trả/hoàn tiền từ quỹ cho thành viên.</p>
            </div>
          </label>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Số tiền (VNĐ)">
            <MoneyInput
              value={amount}
              onValueChange={setAmount}
              className="text-base font-semibold"
              placeholder="160.000"
              required
            />
          </Field>

          {!(kind === 'CHI' && memberId && isAdvance) && (
            <Field label="Hình thức">
              <Select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as any)}>
                <option value="TRANSFER">Chuyển khoản</option>
                <option value="CASH">Tiền mặt</option>
              </Select>
            </Field>
          )}
        </div>

        <Field label="Diễn giải">
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
            placeholder={kind === 'THU' ? 'Nộp Quỹ' : 'VD: Mua 2 ống cầu'}
          />
        </Field>

        <Field label="Ghi chú / Mã CK (tùy chọn)">
          <Input value={referenceCode} onChange={(e) => setReferenceCode(e.target.value)} placeholder="Không bắt buộc" />
        </Field>

        <div className="flex gap-2 pt-2">
          <Button type="button" variant="outline" className="flex-1" onClick={onClose}>Hủy</Button>
          <Button
            type="submit"
            variant={kind === 'THU' ? 'positive' : 'destructive'}
            className="flex-1"
            disabled={saving}
          >
            {saving ? 'Đang lưu...' : kind === 'THU' ? 'Lưu khoản Thu' : 'Lưu khoản Chi'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function BatchContributionModal({
  open,
  onClose,
  members,
  onOptimisticSave,
  onSaved,
  onError,
}: {
  open: boolean;
  onClose: () => void;
  members: Member[];
  onOptimisticSave: (memberIds: number[], amountPer: number, desc: string, method: 'TRANSFER' | 'CASH') => void;
  onSaved: () => void;
  onError: () => void;
}) {
  const { toast } = useToast();
  const activeMembers = members.filter((m) => m.is_active === 1);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [amount, setAmount] = useState('200000');
  const [paymentMethod, setPaymentMethod] = useState<'TRANSFER' | 'CASH'>('TRANSFER');
  const [description, setDescription] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedIds(activeMembers.map((m) => m.id));
    setAmount('200000');
    setPaymentMethod('TRANSFER');
    const now = new Date();
    setDescription(`Nộp Quỹ tháng ${now.getMonth() + 1}/${now.getFullYear()}`);
    setIdempotencyKey(genIdempotencyKey());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const toggleMember = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const intAmount = Math.round(Number(amount.replace(/[^\d]/g, '') || 0));
  const totalAmount = selectedIds.length * intAmount;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) {
      return toast('Chọn ít nhất 1 thành viên', 'error');
    }
    if (intAmount <= 0) {
      return toast('Số tiền mỗi người phải lớn hơn 0', 'error');
    }
    const finalDesc = description.trim() || 'Nộp Quỹ';
    const idsSnapshot = [...selectedIds];

    // Instant 0ms close + optimistic UI; sync to Turso in background
    onOptimisticSave(idsSnapshot, intAmount, finalDesc, paymentMethod);
    toast(`Đang đồng bộ thu quỹ cho ${idsSnapshot.length} người...`, 'info');

    api
      .post<{ count: number; totalAmount: number }>('/api/admin/ledger/batch', {
        member_ids: idsSnapshot,
        amount: intAmount,
        payment_method: paymentMethod,
        description: finalDesc,
        idempotency_key: idempotencyKey,
      })
      .then((res) => {
        toast(`Đã thu quỹ cho ${res.count} người (${formatVND(res.totalAmount)})`, 'success');
        onSaved();
      })
      .catch((err: any) => {
        toast(err.message || 'Không ghi nhận được thu quỹ hàng loạt', 'error');
        onError();
      });
  };

  return (
    <Modal open={open} onClose={onClose} title="Thu quỹ hàng loạt">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Số tiền mỗi người (VNĐ)">
            <MoneyInput
              value={amount}
              onValueChange={setAmount}
              className="text-base font-semibold"
              placeholder="200.000"
              required
            />
          </Field>
          <Field label="Hình thức">
            <Select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as any)}>
              <option value="TRANSFER">Chuyển khoản</option>
              <option value="CASH">Tiền mặt</option>
            </Select>
          </Field>
        </div>

        <Field label="Diễn giải">
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
            placeholder="VD: Nộp Quỹ tháng 12"
          />
        </Field>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-xs font-medium text-foreground">
              Chọn thành viên ({selectedIds.length}/{activeMembers.length})
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedIds(activeMembers.map((m) => m.id))}
                className="rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium hover:bg-muted cursor-pointer"
              >
                Tất cả
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(activeMembers.filter((m) => (m.balance || 0) < 0).map((m) => m.id))}
                className="rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-negative hover:bg-muted cursor-pointer"
              >
                Người nợ
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted cursor-pointer"
              >
                Bỏ chọn
              </button>
            </div>
          </div>

          <div className="max-h-52 overflow-y-auto divide-y divide-border rounded-xl border border-border">
            {activeMembers.map((m) => {
              const checked = selectedIds.includes(m.id);
              const bal = m.balance || 0;
              return (
                <label
                  key={m.id}
                  className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-sm ${
                    checked ? 'bg-accent/25' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleMember(m.id)}
                      className="h-4 w-4 shrink-0 rounded accent-primary"
                    />
                    <span className="truncate font-medium text-foreground">{m.name}</span>
                  </div>
                  <Amount value={bal} signed colored className="shrink-0 text-xs font-semibold" />
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-positive/30 bg-positive-soft/50 px-3.5 py-2.5 text-xs">
          <span className="font-medium text-foreground">Tổng thu ({selectedIds.length} người)</span>
          <Amount value={totalAmount} className="text-base font-bold text-positive" />
        </div>

        <div className="flex gap-2 pt-1">
          <Button type="button" variant="outline" className="flex-1" onClick={onClose}>
            Hủy
          </Button>
          <Button type="submit" variant="positive" className="flex-1" disabled={saving || selectedIds.length === 0}>
            {saving ? 'Đang lưu...' : `Thu ${selectedIds.length} người`}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
