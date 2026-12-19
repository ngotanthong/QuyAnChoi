import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  RotateCcw,
  Wallet,
  BookOpenText,
  ArrowDownLeft,
  ArrowUpRight,
} from 'lucide-react';
import { api, ApiError } from '../api';
import { getCached, invalidateCache, setCached } from '../cache';
import type { LedgerEntry, LedgerEntryType, Member } from '../types';
import { useAuth } from '../context/AuthContext';
import { formatDateTime, genIdempotencyKey, LEDGER_TYPE_META } from '../format';
import { Amount } from '../components/Amount';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, MoneyInput, Select, Textarea, useToast } from '../components/ui';

type SimpleKind = 'THU' | 'CHI';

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
  const [cashOnly, setCashOnly] = useState(false);
  const [groupFilter, setGroupFilter] = useState<'' | 'THU' | 'CHI'>('');
  const [memberId, setMemberId] = useState('');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(!cachedLedger);

  const [showModal, setShowModal] = useState(false);
  const [presetKind, setPresetKind] = useState<SimpleKind>('THU');
  const [presetMemberId, setPresetMemberId] = useState<number | undefined>();
  const [presetAmount, setPresetAmount] = useState<number | undefined>();
  const [reversing, setReversing] = useState<LedgerEntry | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const load = useCallback(async () => {
    const isDefault = !cashOnly && !groupFilter && !memberId && !q.trim();
    if (!isDefault || !getCached('ledger:default')) setLoading(true);
    try {
      const params = new URLSearchParams();
      if (cashOnly) params.set('cashOnly', 'true');
      if (groupFilter) params.set('group', groupFilter);
      if (memberId) params.set('memberId', memberId);
      if (q.trim()) params.set('q', q.trim());
      params.set('limit', '100');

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
      if (isDefault) setCached('ledger:default', lRes);
      setCached('members:public', mRes.members);
    } catch (e: any) {
      toast(e.message || 'Lỗi tải sổ quỹ', 'error');
    } finally {
      setLoading(false);
    }
  }, [cashOnly, groupFilter, memberId, q, toast]);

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
    try {
      await api.post(`/api/admin/ledger/${reversing.id}/reverse`, { reason: reverseReason.trim() });
      invalidateCache();
      toast('Đã tạo bút toán hoàn tác (lịch sử gốc vẫn giữ nguyên)', 'success');
      setReversing(null);
      setReverseReason('');
      load();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      {/* Fund Cash vs Member Balance */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="border-primary/25 bg-accent/30 p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-accent-foreground">
            <Wallet className="h-3.5 w-3.5" /> Tiền thực tế quỹ
          </div>
          <Amount value={summary.fundCashBalance} colored={summary.fundCashBalance < 0} className="mt-1 block text-lg font-bold" />
        </Card>
        <Card className="p-3.5">
          <p className="text-xs text-muted-foreground">Phải thu</p>
          <Amount value={summary.totalReceivable} className="mt-1 block text-lg font-bold text-negative" />
        </Card>
        <Card className="p-3.5">
          <p className="text-xs text-muted-foreground">Phải trả</p>
          <Amount value={summary.totalPayable} className="mt-1 block text-lg font-bold text-positive" />
        </Card>
        <Card className="p-3.5">
          <p className="text-xs text-muted-foreground">Tài sản ròng</p>
          <Amount value={summary.netFundEquity} className="mt-1 block text-lg font-bold text-foreground" />
        </Card>
      </div>

      {/* Simple Thu / Chi buttons for Admin */}
      {isAdmin && (
        <div className="grid grid-cols-2 gap-2.5 sm:flex">
          <Button
            variant="positive"
            onClick={() => {
              setPresetKind('THU');
              setPresetMemberId(undefined);
              setPresetAmount(undefined);
              setShowModal(true);
            }}
          >
            <ArrowDownLeft className="h-4 w-4" /> Ghi Thu
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              setPresetKind('CHI');
              setPresetMemberId(undefined);
              setPresetAmount(undefined);
              setShowModal(true);
            }}
          >
            <ArrowUpRight className="h-4 w-4" /> Ghi Chi
          </Button>
        </div>
      )}

      {/* Simple Filters */}
      <Card className="p-3 space-y-2.5">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm diễn giải hoặc thành viên..." className="pl-9" />
          </div>
          <div className="flex rounded-lg border border-border bg-muted/60 p-1">
            {[
              { id: '', label: 'Tất cả' },
              { id: 'THU', label: 'Thu' },
              { id: 'CHI', label: 'Chi' },
            ].map((item) => (
              <button
                key={item.id || 'all'}
                onClick={() => setGroupFilter(item.id as '' | 'THU' | 'CHI')}
                className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  groupFilter === item.id ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <Select value={memberId} onChange={(e) => setMemberId(e.target.value)}>
            <option value="">Tất cả thành viên</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </Select>
        </div>
        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
            <input type="checkbox" checked={cashOnly} onChange={(e) => setCashOnly(e.target.checked)} className="h-4 w-4 accent-primary" />
            Chỉ hiện giao dịch tiền thực tế quỹ
          </label>
          <span className="text-xs text-muted-foreground">{total} giao dịch</span>
        </div>
      </Card>

      {/* Clean Ledger Rows (long transaction codes hidden) */}
      {loading ? (
        <Card className="h-48 animate-pulse bg-muted/50" />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={<BookOpenText className="h-6 w-6" />}
          title="Chưa có giao dịch sổ quỹ"
          description="Sổ quỹ là nguồn dữ liệu bất biến duy nhất. Không xóa hoặc ghi đè giao dịch."
        />
      ) : (
        <Card className="divide-y divide-border overflow-hidden">
          {entries.map((entry) => {
            const meta = LEDGER_TYPE_META[entry.entry_type] || { short: entry.entry_type, tone: 'neutral' };
            const canReverse =
              isAdmin &&
              entry.entry_type !== 'REVERSAL' &&
              !entry.session_id &&
              !entry.reversed_by_id;
            return (
              <div key={entry.id} className="p-3.5 hover:bg-muted/30" title={`Mã: ${entry.code}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={meta.tone}>{meta.short}</Badge>
                      {entry.member_name && <span className="text-xs font-semibold text-foreground">{entry.member_name}</span>}
                      {entry.reversed_by_id && <Badge tone="negative">Đã hoàn tác</Badge>}
                    </div>
                    <p className="text-sm text-foreground">{entry.description}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {formatDateTime(entry.occurred_at)}
                      {entry.payment_method !== 'INTERNAL' ? ` · ${entry.payment_method === 'TRANSFER' ? 'CK' : 'Tiền mặt'}` : ' · Nội bộ'}
                      {entry.reference_code ? ` · ${entry.reference_code}` : ''}
                    </p>
                  </div>

                  <div className="shrink-0 text-right space-y-1">
                    <Amount value={entry.amount} className="block text-sm font-bold text-foreground" />
                    <div className="text-[11px] space-y-0.5">
                      {entry.fund_cash_delta !== 0 && (
                        <div>
                          <span className="text-muted-foreground">Quỹ: </span>
                          <Amount value={entry.fund_cash_delta} signed colored className="font-semibold" />
                        </div>
                      )}
                      {entry.member_balance_delta !== 0 && (
                        <div>
                          <span className="text-muted-foreground">TV: </span>
                          <Amount value={entry.member_balance_delta} signed colored className="font-semibold" />
                        </div>
                      )}
                    </div>
                    {canReverse && (
                      <button
                        onClick={() => {
                          setReversing(entry);
                          setReverseReason('');
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-negative-soft hover:text-negative hover:border-negative/30 cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" /> Hoàn tác
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </Card>
      )}

      {/* Simple Thu / Chi Modal */}
      <CreateLedgerModal
        open={showModal}
        onClose={() => setShowModal(false)}
        members={members}
        presetKind={presetKind}
        presetMemberId={presetMemberId}
        presetAmount={presetAmount}
        onSaved={() => {
          setShowModal(false);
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
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  members: Member[];
  presetKind: SimpleKind;
  presetMemberId?: number;
  presetAmount?: number;
  onSaved: () => void;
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

  // Map simple Thu/Chi to exact accounting ledger entry_type
  const resolveEntryType = (): LedgerEntryType => {
    if (kind === 'THU') {
      return memberId ? 'FUND_CONTRIBUTION' : 'FUND_INCOME_OTHER';
    }
    if (memberId) {
      return isAdvance ? 'MEMBER_ADVANCE' : 'MEMBER_REFUND';
    }
    return 'FUND_DIRECT_EXPENSE';
  };

  const submit = async (e: React.FormEvent, confirmDuplicate = false) => {
    e.preventDefault();
    const cleaned = amount.replace(/[^\d]/g, '');
    const intAmount = Math.round(Number(cleaned));
    if (!Number.isFinite(intAmount) || intAmount <= 0) {
      return toast('Số tiền phải lớn hơn 0', 'error');
    }
    const entryType = resolveEntryType();
    setSaving(true);
    toast('Đang ghi vào sổ quỹ...', 'info');
    try {
      const payload: Record<string, any> = {
        entry_type: entryType,
        member_id: memberId ? Number(memberId) : null,
        amount: intAmount,
        payment_method: entryType === 'MEMBER_ADVANCE' ? 'INTERNAL' : paymentMethod,
        reference_code: referenceCode.trim() || null,
        description: description.trim() || (kind === 'THU' ? 'Thu quỹ' : 'Chi quỹ'),
        idempotency_key: idempotencyKey,
        confirm_duplicate: confirmDuplicate,
      };

      const res = await api.post('/api/admin/ledger', payload);
      invalidateCache();
      if (res.warnings?.length) {
        toast(res.warnings[0], 'info');
      } else {
        toast(kind === 'THU' ? 'Đã ghi khoản Thu vào sổ quỹ!' : 'Đã ghi khoản Chi vào sổ quỹ!', 'success');
      }
      onSaved();
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 409 && err.data?.duplicate) {
        if (window.confirm(err.message)) {
          return submit(e, true);
        }
      } else {
        toast(err.message || 'Không ghi nhận được giao dịch', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Ghi Thu / Chi">
      <form onSubmit={(e) => submit(e)} className="space-y-4">
        {/* Clean 2-option toggle */}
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
          label={kind === 'THU' ? 'Thành viên đóng tiền (tùy chọn)' : 'Liên quan thành viên (tùy chọn)'}
          hint={
            selectedMember
              ? `Số dư hiện tại: ${(selectedMember.balance || 0) > 0 ? '+' : ''}${(selectedMember.balance || 0).toLocaleString('vi-VN')}₫`
              : kind === 'THU'
              ? 'Để trống nếu là khoản thu chung khác của quỹ.'
              : 'Để trống nếu là khoản chi trực tiếp từ quỹ.'
          }
        >
          <Select value={memberId} onChange={(e) => setMemberId(e.target.value)}>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({(m.balance || 0) > 0 ? '+' : ''}
                {(m.balance || 0).toLocaleString('vi-VN')}₫)
              </option>
            ))}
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
            placeholder={kind === 'THU' ? 'VD: Đóng quỹ tháng 12' : 'VD: Mua 2 ống cầu'}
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
