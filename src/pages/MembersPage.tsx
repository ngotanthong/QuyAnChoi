import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  UserPlus,
  QrCode,
  ArrowDownLeft,
  ArrowUpRight,
  Users,
  Edit3,
  ChevronRight,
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
import { api, ApiError } from '../api';
import { getCached, invalidateCache, setCached } from '../cache';
import type { BankInfo, Gender, LedgerEntry, Member } from '../types';
import { useAuth } from '../context/AuthContext';
import { formatDateTime, formatShortVND, formatVND, LEDGER_TYPE_META } from '../format';
import { Amount, BalanceLabel } from '../components/Amount';
import { VietQRModal } from '../components/VietQRModal';
import { Avatar, Badge, Button, Card, EmptyState, Field, Input, Modal, Select, Textarea, useToast } from '../components/ui';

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
  const netMemberBalance = creditTotal - debtTotal; // +: quỹ nợ TV ròng; -: TV nợ quỹ ròng
  const chartData = members
    .filter((m) => (m.balance || 0) !== 0)
    .sort((a, b) => (a.balance || 0) - (b.balance || 0))
    .map((m) => ({
      id: m.id,
      name: m.nickname || m.name,
      balance: m.balance || 0,
    }));

  return (
    <div className="space-y-4">
      {/* Combined Net Summary + Bar Chart */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs text-muted-foreground">Tổng hợp công nợ thành viên (Âm / Dương)</p>
            <div className="mt-0.5 flex items-baseline gap-2">
              <Amount value={netMemberBalance} signed colored className="text-xl font-bold" />
              <span className="text-xs text-muted-foreground">
                {netMemberBalance > 0
                  ? '(Quỹ đang nợ TV nhiều hơn)'
                  : netMemberBalance < 0
                    ? '(TV đang nợ quỹ nhiều hơn)'
                    : '(Đã cân bằng)'}
              </span>
            </div>
          </div>
          <div className="flex gap-3 text-xs">
            <span className="text-negative font-medium">Nợ quỹ: <Amount value={-debtTotal} /></span>
            <span className="text-positive font-medium">Quỹ nợ: <Amount value={creditTotal} signed /></span>
          </div>
        </div>

        {chartData.length > 0 && (
          <div className="w-full" style={{ height: Math.max(150, Math.min(320, chartData.length * 32 + 24)) }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 16, left: 4, bottom: 4 }}>
                <XAxis
                  type="number"
                  tickFormatter={formatShortVND}
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={92}
                  tick={{ fontSize: 11, fill: 'var(--foreground)' }}
                />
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
                    <Cell
                      key={entry.id}
                      fill={entry.balance >= 0 ? 'var(--positive)' : 'var(--negative)'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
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
                        {m.nickname ? ` · ${m.nickname}` : ''}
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
  const [nickname, setNickname] = useState('');
  const [phone, setPhone] = useState('');
  const [gender, setGender] = useState<Gender>('MALE');
  const [note, setNote] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setNickname(editing.nickname || '');
      setPhone(editing.phone || '');
      setGender(editing.gender);
      setNote(editing.note || '');
      setIsActive(Boolean(editing.is_active));
    } else {
      setName('');
      setNickname('');
      setPhone('');
      setGender('MALE');
      setNote('');
      setIsActive(true);
    }
  }, [open, editing]);

  const submit = async (e: React.FormEvent, confirmDuplicate = false) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        nickname: nickname.trim() || null,
        phone: phone.trim() || null,
        gender,
        note: note.trim() || null,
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
    <Modal open={open} onClose={onClose} title={editing ? 'Sửa thông tin thành viên' : 'Thêm thành viên mới'}>
      <form onSubmit={(e) => submit(e)} className="space-y-4">
        <Field label="Họ và tên">
          <Input value={name} onChange={(e) => setName(e.target.value)} required placeholder="VD: Nguyễn Văn A" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Giới tính" hint="Dùng để tính Nam x2 tiền cầu.">
            <Select value={gender} onChange={(e) => setGender(e.target.value as Gender)}>
              <option value="MALE">Nam</option>
              <option value="FEMALE">Nữ</option>
            </Select>
          </Field>
          <Field label="Biệt danh (tùy chọn)">
            <Input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="VD: Minh Cầu" />
          </Field>
        </div>
        <Field label="Số điện thoại (chỉ Admin xem)">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="09xx..." />
        </Field>
        <Field label="Ghi chú">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ghi chú thêm..." />
        </Field>
        {editing && (
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 accent-primary"
            />
            <span>Đang hoạt động (bỏ chọn nếu ngưng tham gia — lịch sử tài chính vẫn giữ nguyên)</span>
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
  bankInfo,
  onClose,
  onEdit,
  onQuickLedger,
}: {
  memberId: number;
  bankInfo: BankInfo;
  onClose: () => void;
  onEdit: (m: Member) => void;
  onQuickLedger: (type: 'FUND_CONTRIBUTION' | 'MEMBER_REFUND', amount?: number) => void;
}) {
  const { isAdmin } = useAuth();
  const [data, setData] = useState<{ member: Member; ledger: LedgerEntry[] } | null>(null);
  const [showQR, setShowQR] = useState(false);

  useEffect(() => {
    api.get(`/api/members/${memberId}`).then(setData).catch(() => { });
  }, [memberId]);

  if (!data) {
    return (
      <Modal open onClose={onClose} title="Hồ sơ thành viên">
        <div className="py-10 text-center text-sm text-muted-foreground">Đang tải...</div>
      </Modal>
    );
  }

  const { member, ledger } = data;
  const bal = member.balance || 0;

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={member.name}
        subtitle={`${member.gender === 'MALE' ? 'Nam' : 'Nữ'} · ${member.settledSessionsCount || 0} buổi đã chốt`}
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

          <div className="flex flex-wrap gap-2">
            {bal < 0 && (
              <Button className="flex-1" onClick={() => setShowQR(true)}>
                <QrCode className="h-4 w-4" /> Quét QR đóng quỹ
              </Button>
            )}
            {isAdmin && (
              <Button
                variant={bal < 0 ? 'outline' : 'primary'}
                className="flex-1"
                onClick={() => onQuickLedger('FUND_CONTRIBUTION', bal < 0 ? -bal : undefined)}
              >
                <ArrowDownLeft className="h-4 w-4 text-positive" /> Ghi thu tiền
              </Button>
            )}
            {isAdmin && bal > 0 && (
              <Button variant="outline" className="flex-1" onClick={() => onQuickLedger('MEMBER_REFUND', bal)}>
                <ArrowUpRight className="h-4 w-4 text-warning" /> Hoàn tiền
              </Button>
            )}
          </div>

          <div>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Lịch sử giao dịch tài khoản ({ledger.length})
            </h4>
            {ledger.length === 0 ? (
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

      <VietQRModal
        open={showQR}
        onClose={() => setShowQR(false)}
        bankInfo={bankInfo}
        memberName={member.name}
        amount={bal < 0 ? -bal : 0}
      />
    </>
  );
}
