import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Users,
  Utensils,
  Receipt,
  Calculator,
  Minus,
  Plus,
  Trash2,
  Lock,
  CheckCircle2,
  AlertTriangle,
  Droplets,
  History,
  FileEdit,
  Copy,
  UserPlus,
  Share2,
  Camera,
  Download,
} from 'lucide-react';
import { api } from '../api';
import { getCached, invalidateCache, setCached } from '../cache';
import { renderBillBlob } from '../billImage';
// @ts-ignore pure JS calculation module shared with server
import { calculateSessionSettlement } from '../../server/calc.js';
import type {
  AllocationRule,
  DefaultsConfig,
  ExpenseCategory,
  Member,
  PayerType,
  SessionDetailData,
  SessionExpense,
} from '../types';
import { useAuth } from '../context/AuthContext';
import {
  ALLOCATION_RULE_LABELS,
  CATEGORY_META,
  formatDateTime,
  formatVND,
  formatWeekdayDate,
} from '../format';
import { Amount } from '../components/Amount';
import { Avatar, Badge, Button, Card, Field, Input, Modal, MoneyInput, Select, Textarea, useToast } from '../components/ui';

type TabId = 'court' | 'food' | 'expenses' | 'settlement';

export function SessionDetailPage({
  sessionId,
  onBack,
  onOpenMember,
}: {
  sessionId: number;
  onBack: () => void;
  onOpenMember: (id: number) => void;
}) {
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const cacheKey = `session:${sessionId}`;
  const cachedSession = getCached<SessionDetailData>(cacheKey);
  const cachedOv = getCached<{ defaults: DefaultsConfig }>('overview');
  const [data, setData] = useState<SessionDetailData | null>(cachedSession);
  const [defaults, setDefaults] = useState<DefaultsConfig>(cachedOv?.defaults || {});
  const [loading, setLoading] = useState(!cachedSession);
  const [tab, setTab] = useState<TabId>('court');
  const [expandedGuestIds, setExpandedGuestIds] = useState<Record<number, boolean>>({});
  const [expandedFoodGuestIds, setExpandedFoodGuestIds] = useState<Record<number, boolean>>({});

  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [editingExpense, setEditingExpense] = useState<SessionExpense | null>(null);
  const [showDrinkModal, setShowDrinkModal] = useState(false);
  const [showSettleModal, setShowSettleModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showAdjustModal, setShowAdjustModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [settling, setSettling] = useState(false);
  const [settleNote, setSettleNote] = useState('');

  const load = useCallback(async () => {
    const key = `session:${sessionId}`;
    if (!getCached(key)) setLoading(true);
    try {
      const [sData, ov] = await Promise.all([
        api.get<SessionDetailData>(`/api/sessions/${sessionId}`),
        api.get<{ defaults: DefaultsConfig }>('/api/overview'),
      ]);
      setData(sData);
      setDefaults(ov.defaults || {});
      setCached(key, sData);
      setCached('overview', ov);
    } catch (e: any) {
      if (!getCached(key)) toast(e.message || 'Không tải được buổi đánh', 'error');
    } finally {
      setLoading(false);
    }
  }, [sessionId, toast]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !data) {
    return (
      <div className="space-y-3">
        <Card className="h-24 animate-pulse bg-muted/50" />
        <Card className="h-64 animate-pulse bg-muted/50" />
      </div>
    );
  }

  if (!data) {
    return (
      <Card className="p-6 text-center">
        <p className="text-sm text-muted-foreground">Không tìm thấy buổi đánh.</p>
        <Button variant="outline" className="mt-3" onClick={onBack}>
          Quay lại
        </Button>
      </Card>
    );
  }

  const { session, members, courtAttendance, foodAttendance, expenses, drinkItems, preview, settlements } = data;
  const isSettled = session.status === 'SETTLED';
  const canEdit = isAdmin && !isSettled;
  const activeMembers = members.filter((m) => m.is_active === 1 || courtAttendance.some((a) => a.member_id === m.id) || foodAttendance.some((a) => a.member_id === m.id));

  const courtMap = new Map(courtAttendance.map((r) => [r.member_id, r]));
  const foodMap = new Map(foodAttendance.map((r) => [r.member_id, r]));

  const applyOptimistic = (updater: (prev: SessionDetailData) => SessionDetailData) => {
    setData((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      const nextPreview = calculateSessionSettlement({
        session: next.session,
        members: next.members,
        courtAttendance: next.courtAttendance,
        foodAttendance: next.foodAttendance,
        expenses: next.expenses,
        drinkItems: next.drinkItems,
      });
      const updated = { ...next, preview: nextPreview };
      setCached(cacheKey, updated);
      return updated;
    });
  };

  const toggleMaleX2 = async () => {
    if (!canEdit) return;
    const prevVal = session.shuttle_male_x2;
    const nextVal = prevVal ? 0 : 1;
    applyOptimistic((prev) => ({
      ...prev,
      session: { ...prev.session, shuttle_male_x2: nextVal },
    }));
    try {
      const next = await api.put<SessionDetailData>(`/api/admin/sessions/${session.id}`, {
        shuttle_male_x2: Boolean(nextVal),
      });
      setData(next);
      setCached(cacheKey, next);
      invalidateCache('sessions:');
      toast(nextVal ? 'Đã bật Nam x2 tiền cầu' : 'Đã tắt Nam x2 tiền cầu', 'success');
    } catch (e: any) {
      applyOptimistic((prev) => ({
        ...prev,
        session: { ...prev.session, shuttle_male_x2: prevVal },
      }));
      toast(e.message, 'error');
    }
  };

  const updateCourt = (
    memberId: number,
    patch: {
      present: boolean;
      guest_male_count?: number;
      guest_female_count?: number;
      guest_unspecified_count?: number;
      guest_note?: string | null;
    }
  ) => {
    if (!canEdit) return;
    const prevAtt = courtMap.get(memberId);
    const payload = {
      member_id: memberId,
      present: patch.present,
      guest_male_count: patch.guest_male_count ?? prevAtt?.guest_male_count ?? 0,
      guest_female_count: patch.guest_female_count ?? prevAtt?.guest_female_count ?? 0,
      guest_unspecified_count: patch.guest_unspecified_count ?? prevAtt?.guest_unspecified_count ?? 0,
      guest_note: patch.guest_note !== undefined ? patch.guest_note : prevAtt?.guest_note ?? null,
    };

    // Instant 0ms UI update
    applyOptimistic((prev) => {
      const filtered = prev.courtAttendance.filter((r) => r.member_id !== memberId);
      if (payload.present) {
        filtered.push({
          session_id: prev.session.id,
          member_id: memberId,
          present: 1,
          guest_male_count: payload.guest_male_count,
          guest_female_count: payload.guest_female_count,
          guest_unspecified_count: payload.guest_unspecified_count,
          guest_note: payload.guest_note,
        });
      }
      return { ...prev, courtAttendance: filtered };
    });

    // Background fast save (no UI blocking)
    api
      .put(`/api/admin/sessions/${session.id}/attendance/court?fast=1`, payload)
      .then(() => {
        invalidateCache('sessions:');
        invalidateCache('overview');
      })
      .catch((e: any) => {
        toast(e.message || 'Lỗi lưu điểm danh', 'error');
        load();
      });
  };

  const updateFood = (
    memberId: number,
    patch: { present: boolean; guest_count?: number; guest_note?: string | null }
  ) => {
    if (!canEdit) return;
    const prevAtt = foodMap.get(memberId);
    const payload = {
      member_id: memberId,
      present: patch.present,
      guest_count: patch.guest_count ?? prevAtt?.guest_count ?? 0,
      guest_note: patch.guest_note !== undefined ? patch.guest_note : prevAtt?.guest_note ?? null,
    };

    // Instant 0ms UI update
    applyOptimistic((prev) => {
      const filtered = prev.foodAttendance.filter((r) => r.member_id !== memberId);
      if (payload.present) {
        filtered.push({
          session_id: prev.session.id,
          member_id: memberId,
          present: 1,
          guest_count: payload.guest_count,
          guest_note: payload.guest_note,
        });
      }
      return { ...prev, foodAttendance: filtered };
    });

    api
      .put(`/api/admin/sessions/${session.id}/attendance/food?fast=1`, payload)
      .then(() => {
        invalidateCache('sessions:');
      })
      .catch((e: any) => {
        toast(e.message || 'Lỗi lưu ăn uống', 'error');
        load();
      });
  };

  const copyCourtToFood = async () => {
    if (!canEdit) return;
    try {
      const next = await api.post<SessionDetailData>(`/api/admin/sessions/${session.id}/attendance/copy-court-to-food`);
      setData(next);
      toast('Đã sao chép danh sách sân sang ăn uống (vẫn chỉnh độc lập được)', 'success');
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const deleteExpense = async (exp: SessionExpense) => {
    if (!canEdit) return;
    if (!window.confirm(`Xóa khoản chi "${exp.title}" (${formatVND(exp.amount)})?`)) return;
    applyOptimistic((prev) => ({
      ...prev,
      expenses: prev.expenses.filter((e) => e.id !== exp.id),
      drinkItems: prev.drinkItems.filter((d) => d.expense_id !== exp.id),
    }));
    toast('Đang xóa khoản chi...', 'info');
    try {
      const next = await api.delete<SessionDetailData>(`/api/admin/sessions/${session.id}/expenses/${exp.id}`);
      setData(next);
      setCached(cacheKey, next);
      invalidateCache('sessions:');
      toast('Đã xóa khoản chi', 'success');
    } catch (e: any) {
      toast(e.message, 'error');
      load();
    }
  };

  const deleteDrink = async (drinkId: number) => {
    if (!canEdit) return;
    const item = drinkItems.find((d) => d.id === drinkId);
    applyOptimistic((prev) => {
      const nextDrinks = prev.drinkItems.filter((d) => d.id !== drinkId);
      const nextExpenses = prev.expenses.map((e) => {
        if (item && e.id === item.expense_id && e.category === 'DRINK') {
          const sum = nextDrinks.filter((d) => d.expense_id === e.id).reduce((s, d) => s + d.amount, 0);
          return { ...e, amount: sum };
        }
        return e;
      });
      return { ...prev, drinkItems: nextDrinks, expenses: nextExpenses };
    });
    toast('Đang xóa nước uống...', 'info');
    try {
      const next = await api.delete<SessionDetailData>(`/api/admin/sessions/${session.id}/drinks/${drinkId}`);
      setData(next);
      setCached(cacheKey, next);
      invalidateCache('sessions:');
      toast('Đã xóa mục nước uống', 'success');
    } catch (e: any) {
      toast(e.message, 'error');
      load();
    }
  };

  const handleSettle = async () => {
    setSettling(true);
    try {
      const next = await api.post<SessionDetailData>(`/api/admin/sessions/${session.id}/settle`, {
        note: settleNote.trim() || undefined,
      });
      setData(next);
      setCached(cacheKey, next);
      invalidateCache('overview');
      invalidateCache('sessions:');
      invalidateCache('members:');
      invalidateCache('ledger:');
      invalidateCache('stats');
      setShowSettleModal(false);
      setSettleNote('');
      setTab('settlement');
      setShowShareModal(true);
      toast('Đã chốt quyết toán và ghi sổ quỹ thành công!', 'success');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setSettling(false);
    }
  };

  const handleDeleteSession = async () => {
    if (!isAdmin) return;
    setDeleting(true);
    try {
      await api.delete(`/api/admin/sessions/${session.id}`, {
        reason: deleteReason.trim() || undefined,
      });
      invalidateCache();
      toast(
        isSettled
          ? 'Đã xóa buổi đánh và hoàn tác sổ quỹ về trước khi chốt'
          : 'Đã xóa buổi nháp',
        'success'
      );
      setShowDeleteModal(false);
      onBack();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const tabs: { id: TabId; label: string; icon: React.ReactNode; badge?: string }[] = [
    { id: 'court', label: 'Sân cầu', icon: <Users className="h-4 w-4" />, badge: String(preview.counts.totalPlayers) },
    { id: 'food', label: 'Ăn uống', icon: <Utensils className="h-4 w-4" />, badge: String(preview.counts.totalDiners) },
    { id: 'expenses', label: 'Chi phí', icon: <Receipt className="h-4 w-4" />, badge: String(expenses.length) },
    { id: 'settlement', label: 'Quyết toán', icon: <Calculator className="h-4 w-4" /> },
  ];

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" /> Danh sách buổi
        </button>

        <div className="flex items-center gap-1.5">
          {isAdmin && isSettled && (
            <Button variant="outline" size="sm" onClick={() => setShowAdjustModal(true)}>
              <FileEdit className="h-4 w-4" /> Điều chỉnh sau chốt
            </Button>
          )}
          {isAdmin && data.canDelete !== false && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDeleteReason('');
                setShowDeleteModal(true);
              }}
              className="text-negative hover:bg-negative-soft"
            >
              <Trash2 className="h-4 w-4" /> Xóa buổi
            </Button>
          )}
        </div>
      </div>

      {/* Summary Banner */}
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={isSettled ? 'primary' : 'warning'}>
                {isSettled ? (
                  <>
                    <Lock className="h-3 w-3" />{' '}
                    {session.settlement_version > 1
                      ? `Đã chốt · v${session.settlement_version}`
                      : 'Đã chốt'}
                  </>
                ) : (
                  'Đang mở (Nháp)'
                )}
              </Badge>
              {Boolean(session.shuttle_male_x2) && <Badge tone="warning">Nam x2 tiền cầu</Badge>}
            </div>
            <h1 className="text-lg font-bold text-foreground sm:text-xl">{session.title}</h1>
            <p className="text-xs text-muted-foreground">
              {formatWeekdayDate(session.play_date)}
              {session.start_time ? ` · ${session.start_time}${session.end_time ? `–${session.end_time}` : ''}` : ''}
              {session.location ? ` · ${session.location}` : ''}
              {` · ${session.court_count} sân`}
            </p>
          </div>
          <div className="text-left sm:text-right">
            <p className="text-xs text-muted-foreground">Tổng chi phí buổi</p>
            <Amount value={preview.totals.totalExpense} className="text-xl font-bold text-foreground" />
          </div>
        </div>

        {/* Nam x2 Switch */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">Chế độ Nam x2 tiền cầu</p>
            <p className="text-xs text-muted-foreground">
              {session.shuttle_male_x2
                ? 'Đang bật: Nam x2 tiền cầu.'
                : 'Đang tắt: Tiền cầu chia đều theo số người đánh.'}
            </p>
          </div>
          {canEdit ? (
            <button
              onClick={toggleMaleX2}
              className={`relative h-7 w-12 shrink-0 rounded-full transition-colors cursor-pointer ${
                session.shuttle_male_x2 ? 'bg-primary' : 'bg-border'
              }`}
              role="switch"
              aria-checked={Boolean(session.shuttle_male_x2)}
            >
              <span
                className={`absolute top-1 left-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  session.shuttle_male_x2 ? 'translate-x-5' : ''
                }`}
              />
            </button>
          ) : (
            <Badge tone={session.shuttle_male_x2 ? 'primary' : 'neutral'}>
              {session.shuttle_male_x2 ? 'Bật' : 'Tắt'}
            </Badge>
          )}
        </div>

        {isAdmin && isSettled && data.canDelete === false && data.deleteBlockedReason && (
          <div className="mt-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
            {data.deleteBlockedReason}
          </div>
        )}

        {preview.errors.length > 0 && (
          <div className="mt-3 space-y-1 rounded-xl border border-negative/30 bg-negative-soft p-3 text-xs text-negative">
            {preview.errors.map((err, i) => (
              <div key={i} className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{err}</span>
              </div>
            ))}
          </div>
        )}

        {preview.warnings.length > 0 && (
          <div className="mt-2 space-y-1 rounded-xl border border-warning/30 bg-warning-soft p-3 text-xs text-warning">
            {preview.warnings.map((w, i) => (
              <div key={i} className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Sub-navigation tabs */}
      <div className="grid grid-cols-4 gap-1 rounded-xl border border-border bg-muted/60 p-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex flex-col items-center justify-center gap-1 rounded-lg py-2 text-[11px] font-medium transition-colors sm:flex-row sm:gap-1.5 sm:text-xs cursor-pointer ${
              tab === t.id ? 'bg-card text-primary shadow-xs' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t.icon}
            <span className="truncate">{t.label}</span>
            {t.badge && (
              <span className={`hidden rounded-full px-1.5 py-0.2 text-[10px] sm:inline ${tab === t.id ? 'bg-accent text-accent-foreground' : 'bg-secondary text-muted-foreground'}`}>
                {t.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ================= TAB 1: COURT ATTENDANCE ================= */}
      {tab === 'court' && (() => {
        const checkedCourt = activeMembers.filter((m) => Boolean(courtMap.get(m.id)?.present));
        const uncheckedCourt = activeMembers.filter((m) => !courtMap.get(m.id)?.present);

        const renderCourtMember = (m: Member) => {
          const att = courtMap.get(m.id);
          const present = Boolean(att?.present);
          const gMale = att?.guest_male_count || 0;
          const gFemale = att?.guest_female_count || 0;
          const gUnspec = att?.guest_unspecified_count || 0;
          const totalGuests = gMale + gFemale + gUnspec;
          const headCount = present ? 1 + totalGuests : 0;
          const isGuestOpen = Boolean(expandedGuestIds[m.id]);

          return (
            <div
              key={m.id}
              className={`rounded-xl border p-3 transition-colors ${
                present ? 'border-primary/35 bg-accent/25' : 'border-border bg-card'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={present}
                    disabled={!canEdit}
                    onChange={() => canEdit && updateCourt(m.id, { present: !present })}
                    className="h-5 w-5 shrink-0 rounded accent-primary cursor-pointer disabled:cursor-default"
                  />
                  <button
                    type="button"
                    disabled={!canEdit || present}
                    onClick={() => updateCourt(m.id, { present: true })}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left disabled:cursor-default cursor-pointer"
                  >
                    <Avatar name={m.name} color={m.avatar_color} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">{m.name}</p>
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span>{m.gender === 'MALE' ? 'Nam' : 'Nữ'}</span>
                        {present && Boolean(session.shuttle_male_x2) && (
                          <span className="text-primary font-medium">
                            · {(m.gender === 'MALE' ? 2 : 1) + gMale * 2 + gFemale + gUnspec} phần
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                </div>

                {present && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedGuestIds((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                        }
                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium cursor-pointer ${
                          isGuestOpen || totalGuests > 0
                            ? 'border-primary/40 bg-primary/10 text-primary'
                            : 'border-border bg-card text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        <span>{totalGuests > 0 ? `+${totalGuests}` : 'Khách'}</span>
                      </button>
                    )}
                    <Badge tone="primary">{headCount}ng</Badge>
                  </div>
                )}
              </div>

              {/* Single-line compact guest controls (hidden by default until toggled) */}
              {present && (isGuestOpen || gUnspec > 0) && (
                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 animate-[expand-in_0.16s_ease-out]">
                  <div className="flex items-center gap-1">
                    <span className="text-xs font-medium text-foreground">Nam</span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => updateCourt(m.id, { present: true, guest_male_count: Math.max(0, gMale - 1) })}
                        className="flex h-7 w-7 items-center justify-center rounded-md bg-secondary text-foreground hover:bg-border cursor-pointer"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <span className="w-5 text-center font-mono text-sm font-semibold">{gMale}</span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => updateCourt(m.id, { present: true, guest_male_count: gMale + 1 })}
                        className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary hover:bg-primary/20 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <span className="text-xs font-medium text-foreground">Nữ</span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => updateCourt(m.id, { present: true, guest_female_count: Math.max(0, gFemale - 1) })}
                        className="flex h-7 w-7 items-center justify-center rounded-md bg-secondary text-foreground hover:bg-border cursor-pointer"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <span className="w-5 text-center font-mono text-sm font-semibold">{gFemale}</span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => updateCourt(m.id, { present: true, guest_female_count: gFemale + 1 })}
                        className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary hover:bg-primary/20 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {gUnspec > 0 && (
                    <div className="flex items-center gap-1 rounded-md border border-negative/40 bg-negative-soft px-1.5 py-0.5 text-[11px] text-negative">
                      <span>?{gUnspec}</span>
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              updateCourt(m.id, {
                                present: true,
                                guest_unspecified_count: gUnspec - 1,
                                guest_male_count: gMale + 1,
                              })
                            }
                            className="rounded bg-card px-1 font-medium text-foreground border border-border cursor-pointer"
                          >
                            N
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateCourt(m.id, {
                                present: true,
                                guest_unspecified_count: gUnspec - 1,
                                guest_female_count: gFemale + 1,
                              })
                            }
                            className="rounded bg-card px-1 font-medium text-foreground border border-border cursor-pointer"
                          >
                            Nữ
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        };

        return (
          <Card className="p-4 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Điểm danh sân cầu (độc lập với ăn uống)</h2>
              <p className="text-xs text-muted-foreground">
                Tổng {preview.counts.totalPlayers} người đánh ({preview.counts.courtMembers} TV + {preview.counts.totalCourtGuests} khách).
                {Boolean(session.shuttle_male_x2) && ` Tổng phần cầu: ${preview.counts.totalShuttleWeights}.`}
              </p>
            </div>

            {activeMembers.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                Chưa có thành viên nào. Thêm thành viên ở tab "Thành viên".
              </p>
            ) : (
              <>
                {checkedCourt.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-primary">
                      Đã điểm danh ({checkedCourt.length})
                    </p>
                    {checkedCourt.map(renderCourtMember)}
                  </div>
                )}

                {uncheckedCourt.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Chưa điểm danh ({uncheckedCourt.length})
                    </p>
                    {uncheckedCourt.map(renderCourtMember)}
                  </div>
                )}
              </>
            )}
          </Card>
        );
      })()}

      {/* ================= TAB 2: FOOD ATTENDANCE (INDEPENDENT) ================= */}
      {tab === 'food' && (() => {
        const checkedFood = activeMembers.filter((m) => Boolean(foodMap.get(m.id)?.present));
        const playedNotFood = activeMembers.filter(
          (m) => !foodMap.get(m.id)?.present && Boolean(courtMap.get(m.id)?.present)
        );
        const othersNotFood = activeMembers.filter(
          (m) => !foodMap.get(m.id)?.present && !courtMap.get(m.id)?.present
        );

        const renderFoodMember = (m: Member) => {
          const att = foodMap.get(m.id);
          const present = Boolean(att?.present);
          const guestCount = att?.guest_count || 0;
          const played = Boolean(courtMap.get(m.id)?.present);
          const isGuestOpen = Boolean(expandedFoodGuestIds[m.id]);

          return (
            <div
              key={m.id}
              className={`rounded-xl border p-3 transition-colors ${
                present ? 'border-positive/35 bg-positive-soft/60' : 'border-border bg-card'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={present}
                    disabled={!canEdit}
                    onChange={() => canEdit && updateFood(m.id, { present: !present })}
                    className="h-5 w-5 shrink-0 rounded accent-primary cursor-pointer disabled:cursor-default"
                  />
                  <button
                    type="button"
                    disabled={!canEdit || present}
                    onClick={() => updateFood(m.id, { present: true })}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left disabled:cursor-default cursor-pointer"
                  >
                    <Avatar name={m.name} color={m.avatar_color} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">{m.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {played ? 'Có đánh cầu' : 'Chỉ đi ăn'}
                      </p>
                    </div>
                  </button>
                </div>

                {present && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedFoodGuestIds((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                        }
                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium cursor-pointer ${
                          isGuestOpen || guestCount > 0
                            ? 'border-positive/40 bg-positive/10 text-positive'
                            : 'border-border bg-card text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        <span>{guestCount > 0 ? `+${guestCount}` : 'Khách'}</span>
                      </button>
                    )}
                    <Badge tone="positive">{1 + guestCount}ng</Badge>
                  </div>
                )}
              </div>

              {present && isGuestOpen && (
                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 animate-[expand-in_0.16s_ease-out]">
                  <span className="text-xs font-medium text-foreground">Khách ăn đi cùng</span>
                  <div className="flex items-center gap-1">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => updateFood(m.id, { present: true, guest_count: Math.max(0, guestCount - 1) })}
                        className="flex h-7 w-7 items-center justify-center rounded-md bg-secondary text-foreground hover:bg-border cursor-pointer"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <span className="w-6 text-center font-mono text-sm font-semibold">{guestCount}</span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => updateFood(m.id, { present: true, guest_count: guestCount + 1 })}
                        className="flex h-7 w-7 items-center justify-center rounded-md bg-positive/15 text-positive cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        };

        return (
          <Card className="p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Danh sách ăn uống (độc lập)</h2>
                <p className="text-xs text-muted-foreground">
                  Tổng {preview.counts.totalDiners} suất ăn. Ưu tiên hiển thị người đã chọn và người có đánh cầu.
                </p>
              </div>
              {canEdit && (
                <Button variant="outline" size="sm" onClick={copyCourtToFood}>
                  <Copy className="h-3.5 w-3.5" /> Chép từ sân cầu
                </Button>
              )}
            </div>

            {checkedFood.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-positive">
                  Đã chọn ăn ({checkedFood.length})
                </p>
                {checkedFood.map(renderFoodMember)}
              </div>
            )}

            {playedNotFood.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-primary">
                  Có đánh cầu · Chưa chọn ăn ({playedNotFood.length})
                </p>
                {playedNotFood.map(renderFoodMember)}
              </div>
            )}

            {othersNotFood.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Thành viên khác ({othersNotFood.length})
                </p>
                {othersNotFood.map(renderFoodMember)}
              </div>
            )}
          </Card>
        );
      })()}

      {/* ================= TAB 3: EXPENSES & DRINKS ================= */}
      {tab === 'expenses' && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Các khoản chi của buổi</h2>
                <p className="text-xs text-muted-foreground">
                  Quỹ chi: <Amount value={preview.totals.totalPaidByFund} /> · Thành viên ứng: <Amount value={preview.totals.totalAdvancedByMembers} />
                </p>
              </div>
              {canEdit && (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShowDrinkModal(true)}
                  >
                    <Droplets className="h-4 w-4 text-sky-600" /> Ghi nước
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setEditingExpense(null);
                      setShowExpenseModal(true);
                    }}
                  >
                    <Plus className="h-4 w-4" /> Thêm khoản chi
                  </Button>
                </div>
              )}
            </div>

            {expenses.length === 0 ? (
              <p className="rounded-lg bg-muted/40 py-8 text-center text-xs text-muted-foreground">
                Chưa có khoản chi nào. Thêm tiền sân, tiền cầu, ăn uống hoặc nước uống.
              </p>
            ) : (
              <div className="space-y-2.5">
                {expenses.map((exp) => {
                  const meta = CATEGORY_META[exp.category];
                  return (
                    <div
                      key={exp.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-border bg-card p-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.colorClass}`}>
                            {meta.label}
                          </span>
                          <span className="text-sm font-semibold text-foreground">{exp.title}</span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Người trả:{' '}
                          <span className="font-medium text-foreground">
                            {exp.payer_type === 'MEMBER' ? `${exp.payer_member_name} (ứng tiền)` : 'Quỹ chi trực tiếp'}
                          </span>
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Phân bổ: {ALLOCATION_RULE_LABELS[exp.allocation_rule]}
                        </p>
                        {exp.note && <p className="text-[11px] italic text-muted-foreground">{exp.note}</p>}
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <Amount value={exp.amount} className="text-sm font-bold text-foreground" />
                        {canEdit && (
                          <div className="flex gap-1">
                            <button
                              onClick={() => {
                                setEditingExpense(exp);
                                setShowExpenseModal(true);
                              }}
                              className="rounded-lg border border-border px-2 py-1 text-[11px] font-medium hover:bg-secondary cursor-pointer"
                            >
                              Sửa
                            </button>
                            <button
                              onClick={() => deleteExpense(exp)}
                              className="rounded-lg border border-negative/25 px-2 py-1 text-[11px] font-medium text-negative hover:bg-negative-soft cursor-pointer"
                            >
                              Xóa
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Drink items list (per bottle with unit price snapshot) */}
          <Card className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                  <Droplets className="h-4 w-4 text-sky-600" /> Chi tiết nước uống theo chai
                </h2>
                <p className="text-xs text-muted-foreground">
                  Đơn giá được lưu cố định tại thời điểm ghi nhận. Tổng: <Amount value={preview.totals.drinkItemsTotal} />
                </p>
              </div>
              {canEdit && (
                <Button size="sm" variant="outline" onClick={() => setShowDrinkModal(true)}>
                  <Plus className="h-4 w-4" /> Thêm chai
                </Button>
              )}
            </div>

            {drinkItems.length === 0 ? (
              <p className="rounded-lg bg-muted/40 py-5 text-center text-xs text-muted-foreground">
                Chưa ghi nhận nước uống riêng theo chai.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {drinkItems.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium text-foreground">
                        {d.member_name} · <span className="text-muted-foreground font-normal">{d.drink_name}</span>
                      </p>
                      <p className="text-xs text-muted-foreground font-mono">
                        {d.quantity} chai × {formatVND(d.unit_price)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Amount value={d.amount} className="font-semibold text-foreground" />
                      {canEdit && (
                        <button
                          onClick={() => deleteDrink(d.id)}
                          className="rounded-lg p-1.5 text-negative hover:bg-negative-soft cursor-pointer"
                          aria-label="Xóa"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ================= TAB 4: SETTLEMENT ================= */}
      {tab === 'settlement' && (
        <div className="space-y-4">
          {/* Screenshot-ready Summary Card when settled */}
          {isSettled && (
            <ShareSummaryCard
              data={data}
              onOpenFullModal={() => setShowShareModal(true)}
            />
          )}

          {/* Category Summary */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            {[
              { label: 'Tiền sân', val: preview.totals.court },
              { label: 'Tiền cầu', val: preview.totals.shuttle },
              { label: 'Ăn uống', val: preview.totals.food },
              { label: 'Nước uống', val: preview.totals.drink },
              { label: 'Khác', val: preview.totals.other },
            ].map((item) => (
              <Card key={item.label} className="p-3">
                <p className="text-[11px] text-muted-foreground">{item.label}</p>
                <Amount value={item.val} className="mt-1 block text-sm font-bold text-foreground" />
              </Card>
            ))}
          </div>

          {/* Per-member settlement table */}
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  {isSettled
                    ? session.settlement_version > 1
                      ? `Bảng quyết toán đã chốt (đã chỉnh v${session.settlement_version})`
                      : 'Bảng quyết toán đã chốt'
                    : 'Tạm tính quyết toán (chưa ghi sổ quỹ)'}
                </h2>
                <p className="text-xs text-muted-foreground">
                  Tổng phân bổ TV: <Amount value={preview.totals.totalAllocatedToMembers} />
                  {preview.totals.totalFundAbsorbed > 0 && (
                    <> · Quỹ chịu chung: <Amount value={preview.totals.totalFundAbsorbed} /></>
                  )}
                </p>
              </div>
              {canEdit && (
                <Button
                  onClick={() => setShowSettleModal(true)}
                  disabled={!preview.canSettle}
                  className="bg-primary text-primary-foreground"
                >
                  <CheckCircle2 className="h-4 w-4" /> Chốt quyết toán
                </Button>
              )}
            </div>

            {preview.lines.length === 0 ? (
              <p className="p-8 text-center text-xs text-muted-foreground">
                Chưa có dữ liệu điểm danh hoặc chi phí để tính toán.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead className="border-b border-border bg-muted/50 text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Thành viên</th>
                      <th className="px-2 py-2.5 text-right font-medium">Sân</th>
                      <th className="px-2 py-2.5 text-right font-medium">
                        Cầu {preview.shuttleMaleX2 ? '(x2)' : ''}
                      </th>
                      <th className="px-2 py-2.5 text-right font-medium">Ăn</th>
                      <th className="px-2 py-2.5 text-right font-medium">Nước</th>
                      <th className="px-2 py-2.5 text-right font-medium">Khác</th>
                      <th className="px-2 py-2.5 text-right font-medium">Phải chịu</th>
                      <th className="px-2 py-2.5 text-right font-medium">Đã ứng</th>
                      <th className="px-4 py-2.5 text-right font-medium">Chênh lệch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {preview.lines.map((line) => {
                      const guestParts = [];
                      if (line.courtGuestMale > 0) guestParts.push(`${line.courtGuestMale}K Nam`);
                      if (line.courtGuestFemale > 0) guestParts.push(`${line.courtGuestFemale}K Nữ`);
                      if (line.courtGuestUnspecified > 0) guestParts.push(`${line.courtGuestUnspecified}K ?`);
                      return (
                        <tr key={line.memberId} className="hover:bg-muted/30">
                          <td className="px-4 py-3">
                            <button
                              onClick={() => onOpenMember(line.memberId)}
                              className="text-left hover:underline cursor-pointer"
                            >
                              <p className="font-semibold text-foreground">{line.name}</p>
                              <p className="text-[11px] text-muted-foreground">
                                {line.courtPresent ? `Đánh ${line.courtHeadCount}` : 'Không đánh'}
                                {guestParts.length > 0 ? ` (+${guestParts.join(', ')})` : ''}
                                {line.foodPresent ? ` · Ăn ${line.foodHeadCount}` : ''}
                              </p>
                            </button>
                          </td>
                          <td className="px-2 py-3 text-right"><Amount value={line.courtShare} /></td>
                          <td className="px-2 py-3 text-right"><Amount value={line.shuttleShare} /></td>
                          <td className="px-2 py-3 text-right"><Amount value={line.foodShare} /></td>
                          <td className="px-2 py-3 text-right"><Amount value={line.drinkShare} /></td>
                          <td className="px-2 py-3 text-right"><Amount value={line.otherShare} /></td>
                          <td className="px-2 py-3 text-right font-semibold"><Amount value={line.totalCharge} /></td>
                          <td className="px-2 py-3 text-right text-primary font-medium">
                            {line.advanceAmount > 0 ? <Amount value={line.advanceAmount} signed /> : '—'}
                          </td>
                          <td className="px-4 py-3 text-right font-bold">
                            <Amount value={line.netDelta} signed colored />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="border-t border-border bg-muted/30 px-4 py-2.5 text-[11px] text-muted-foreground">
              Ghi chú dấu: <span className="font-medium text-positive">Xanh lá (+)</span> là quỹ đang nợ thành viên (do ứng tiền vượt phần chịu).{' '}
              <span className="font-medium text-negative">Đỏ (−)</span> là thành viên còn nợ quỹ buổi này. Số dư sẽ cộng dồn vào tài khoản thành viên.
            </div>
          </Card>

          {/* Settlement Version / Adjustment History */}
          {settlements.length > 0 && (
            <Card className="p-4 space-y-3">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <History className="h-4 w-4 text-primary" /> Lịch sử chốt &amp; điều chỉnh
              </h3>
              <div className="space-y-2">
                {settlements.map((st) => (
                  <div key={st.id} className="rounded-xl border border-border bg-muted/30 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge tone={st.is_adjustment ? 'warning' : 'primary'}>
                          {st.is_adjustment ? `Điều chỉnh v${st.version}` : `Chốt gốc v${st.version}`}
                        </Badge>
                        <span className="font-medium text-foreground">{st.reason || '—'}</span>
                      </div>
                      <span className="text-muted-foreground">
                        {st.created_by} · {formatDateTime(st.created_at)}
                      </span>
                    </div>
                    {st.summary?.totals && (
                      <p className="mt-1.5 text-muted-foreground">
                        Tổng chi: <Amount value={st.summary.totals.totalExpense} className="font-medium text-foreground" /> ·
                        Quỹ chi: <Amount value={st.summary.totals.totalPaidByFund} /> ·
                        TV ứng: <Amount value={st.summary.totals.totalAdvancedByMembers} />
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Modals */}
      <ExpenseModal
        open={showExpenseModal}
        onClose={() => setShowExpenseModal(false)}
        sessionId={session.id}
        members={activeMembers}
        defaults={defaults}
        editing={editingExpense}
        onOptimisticSave={(optimisticExp, isEdit) => {
          setShowExpenseModal(false);
          applyOptimistic((prev) => ({
            ...prev,
            expenses: isEdit
              ? prev.expenses.map((e) => (e.id === optimisticExp.id ? optimisticExp : e))
              : [...prev.expenses, optimisticExp],
          }));
        }}
        onSaved={(updated) => {
          setData(updated);
          setCached(cacheKey, updated);
          invalidateCache('sessions:');
          toast(editingExpense ? 'Đã cập nhật khoản chi' : 'Đã thêm khoản chi', 'success');
        }}
        onError={() => load()}
      />

      <DrinkModal
        open={showDrinkModal}
        onClose={() => setShowDrinkModal(false)}
        sessionId={session.id}
        members={activeMembers}
        defaults={defaults}
        drinkExpenses={expenses.filter((e) => e.category === 'DRINK')}
        onOptimisticSave={(optimisticDrink, newDrinkExpense) => {
          setShowDrinkModal(false);
          applyOptimistic((prev) => {
            const nextExpenses = newDrinkExpense
              ? [...prev.expenses, newDrinkExpense]
              : prev.expenses.map((e) =>
                  e.id === optimisticDrink.expense_id
                    ? { ...e, amount: e.amount + optimisticDrink.amount }
                    : e
                );
            return {
              ...prev,
              expenses: nextExpenses,
              drinkItems: [...prev.drinkItems, optimisticDrink],
            };
          });
        }}
        onSaved={(updated) => {
          setData(updated);
          setCached(cacheKey, updated);
          invalidateCache('sessions:');
          toast('Đã thêm nước uống', 'success');
        }}
        onError={() => load()}
      />

      {/* Confirm Settle Modal */}
      <Modal
        open={showSettleModal}
        onClose={() => setShowSettleModal(false)}
        title="Xác nhận chốt quyết toán buổi"
        subtitle="Sau khi chốt, dữ liệu được ghi vào sổ quỹ (ledger) và khóa chỉnh sửa trực tiếp."
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-muted/40 p-3.5 text-sm space-y-1.5">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Tổng chi phí</span>
              <Amount value={preview.totals.totalExpense} className="font-bold" />
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Quỹ chi trực tiếp (giảm tiền thực tế)</span>
              <Amount value={preview.totals.totalPaidByFund} className="font-semibold text-negative" />
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Thành viên ứng tiền (cộng số dư TV)</span>
              <Amount value={preview.totals.totalAdvancedByMembers} className="font-semibold text-positive" />
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Số thành viên bị trừ phí</span>
              <span className="font-semibold">{preview.lines.filter((l) => l.totalCharge > 0).length} người</span>
            </div>
          </div>

          <Field label="Ghi chú chốt sổ (tùy chọn)">
            <Input
              value={settleNote}
              onChange={(e) => setSettleNote(e.target.value)}
              placeholder="VD: Đã kiểm tra hóa đơn sân & nước"
            />
          </Field>

          <p className="text-xs text-muted-foreground">
            Hệ thống <strong>không tự động hoàn tiền</strong> cho người ứng. Khi trả lại tiền mặt/CK cho người ứng, Admin tạo giao dịch "Hoàn tiền" riêng trong Sổ quỹ.
          </p>

          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setShowSettleModal(false)}>
              Quay lại
            </Button>
            <Button className="flex-1" onClick={handleSettle} disabled={settling}>
              {settling ? 'Đang chốt...' : 'Xác nhận chốt'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Confirm Delete Session Modal */}
      <Modal
        open={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        title={isSettled ? 'Xóa buổi đánh đã chốt' : 'Xóa buổi nháp'}
        subtitle={
          isSettled
            ? 'Chưa có ai đóng/nhận tiền sau khi chốt buổi này. Hệ thống sẽ hoàn tác các khoản đã tính để số dư mọi người trở về như cũ.'
            : 'Buổi nháp chưa ghi sổ quỹ nên có thể xóa ngay.'
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-negative/25 bg-negative-soft p-3 text-xs text-negative">
            Bạn sắp xóa buổi <strong>{session.title}</strong> ({formatVND(preview.totals.totalExpense)}).
          </div>
          {isSettled && (
            <Field label="Lý do xóa (tùy chọn)">
              <Input
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="VD: Tạo nhầm buổi đánh"
              />
            </Field>
          )}
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setShowDeleteModal(false)}>
              Hủy
            </Button>
            <Button variant="destructive" className="flex-1" onClick={handleDeleteSession} disabled={deleting}>
              {deleting ? 'Đang xóa...' : 'Xác nhận xóa'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Full-screen Bill Modal (auto-opens after settling) */}
      {isSettled && (
        <Modal
          open={showShareModal}
          onClose={() => setShowShareModal(false)}
          title="Bill tổng hợp"
          maxWidth="max-w-md"
          fullScreenOnMobile
        >
          <ShareSummaryCard data={data} compact />
        </Modal>
      )}

      {/* Adjust Settled Session Modal */}
      {isSettled && (
        <AdjustSessionModal
          open={showAdjustModal}
          onClose={() => setShowAdjustModal(false)}
          data={data}
          onSaved={(updated) => {
            setData(updated);
            setCached(cacheKey, updated);
            invalidateCache('overview');
            invalidateCache('sessions:');
            invalidateCache('members:');
            invalidateCache('ledger:');
            invalidateCache('stats');
            setShowAdjustModal(false);
            toast('Đã tạo bản ghi điều chỉnh quyết toán và ghi nhật ký!', 'success');
          }}
        />
      )}
    </div>
  );
}

function ShareSummaryCard({
  data,
  compact = false,
  onOpenFullModal,
}: {
  data: SessionDetailData;
  compact?: boolean;
  onOpenFullModal?: () => void;
}) {
  const { toast } = useToast();
  const { session, expenses, drinkItems, preview, members, settlements } = data;
  const settled = session.status === 'SETTLED' && settlements.length > 0 ? settlements[0] : null;
  const billLines = settled
    ? settled.lines.map((l) => ({
        memberId: l.member_id,
        name: l.member_name,
        headCount: l.breakdown?.courtHeadCount || 1,
        totalCharge: l.total_charge,
        netDelta: l.net_delta,
      }))
    : preview.lines.map((l) => ({
        memberId: l.memberId,
        name: l.name,
        headCount: l.courtHeadCount || 1,
        totalCharge: l.totalCharge,
        netDelta: l.netDelta,
      }));

  const debtors = members
    .filter((m) => (m.current_balance ?? 0) < 0)
    .sort((a, b) => (a.current_balance ?? 0) - (b.current_balance ?? 0));

  const creditors = members
    .filter((m) => (m.current_balance ?? 0) > 0)
    .sort((a, b) => (b.current_balance ?? 0) - (a.current_balance ?? 0));

  const [exporting, setExporting] = useState(false);

  const copyImage = async () => {
    setExporting(true);
    try {
      const blob = await renderBillBlob(data);
      const canClipboardImage =
        typeof ClipboardItem !== 'undefined' &&
        Boolean(navigator.clipboard?.write);

      if (canClipboardImage) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          toast('Đã sao chép ảnh Bill! Dán thẳng vào Zalo / Messenger.', 'success');
          return;
        } catch {
          // iOS Safari may block async clipboard.write after await; fall through to share/download
        }
      }

      const file = new File([blob], `bill-${session.code}.png`, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `Bill ${session.title}` });
        return;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bill-${session.code}.png`;
      a.click();
      URL.revokeObjectURL(url);
      toast('Đã tải ảnh Bill về máy!', 'success');
    } catch (e: any) {
      if (e?.name !== 'AbortError') {
        toast(e.message || 'Không xuất được ảnh Bill', 'error');
      }
    } finally {
      setExporting(false);
    }
  };

  const downloadImage = async () => {
    setExporting(true);
    try {
      const blob = await renderBillBlob(data);
      const file = new File([blob], `bill-${session.code}.png`, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `Bill ${session.title}` });
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bill-${session.code}.png`;
      a.click();
      URL.revokeObjectURL(url);
      toast('Đã tải ảnh Bill về máy!', 'success');
    } catch (e: any) {
      if (e?.name !== 'AbortError') {
        toast(e.message || 'Không tải được ảnh Bill', 'error');
      }
    } finally {
      setExporting(false);
    }
  };

  return (
    <Card className={`${compact ? 'border-0 shadow-none' : 'border-primary/30 p-4'} space-y-3`}>
      {!compact && (
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-primary">
            <Camera className="h-4 w-4" /> Bill tổng hợp
          </h2>
          {onOpenFullModal && (
            <Button size="sm" onClick={onOpenFullModal}>
              <Camera className="h-3.5 w-3.5" /> Mở Bill full màn hình
            </Button>
          )}
        </div>
      )}

      {/* Receipt / Bill Style Card */}
      <div className="mx-auto w-full max-w-md overflow-hidden rounded-xl border border-border bg-white text-neutral-900 shadow-xs">
        <div className="h-1.5 w-full bg-primary" />
        <div className="p-4 space-y-3 text-xs">
          {/* Header */}
          <div className="text-center border-b border-dashed border-neutral-300 pb-3">
            <p className="text-base font-extrabold tracking-tight text-neutral-900 uppercase">
              {session.title}
            </p>
            <p className="mt-0.5 text-[11px] text-neutral-500">
              {formatWeekdayDate(session.play_date)} · {preview.counts.totalPlayers} người đánh
              {preview.counts.totalDiners > 0 ? ` · ${preview.counts.totalDiners} người đi ăn` : ''}
              {session.shuttle_male_x2 ? ' · Nam x2' : ''}
            </p>
          </div>

          {/* 1. Expenses today */}
          <div className="space-y-1.5 border-b border-dashed border-neutral-300 pb-3">
            {expenses.map((exp) => {
              const linkedDrinks = exp.category === 'DRINK' ? drinkItems.filter((d) => d.expense_id === exp.id) : [];
              const drinkList = linkedDrinks.length > 0 ? linkedDrinks : (exp.category === 'DRINK' ? drinkItems : []);
              const drinkNames = [...new Set(drinkList.map((d) => d.member_name).filter(Boolean))];
              const detailText =
                exp.category === 'DRINK' && drinkNames.length > 0
                  ? ` (${drinkNames.join(', ')})`
                  : exp.note
                  ? ` (${exp.note})`
                  : '';

              return (
                <div key={exp.id} className="flex items-center justify-between gap-2">
                  <span className="truncate text-neutral-700">
                    <strong className="text-neutral-900">{CATEGORY_META[exp.category].label}</strong>
                    {detailText}
                    <span className="text-neutral-400">
                      {' '}· {exp.payer_type === 'MEMBER' ? `${exp.payer_member_name} ứng` : 'Quỹ'}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono font-semibold text-neutral-900">
                    {formatVND(exp.amount)}
                  </span>
                </div>
              );
            })}
            <div className="flex items-center justify-between border-t border-dashed border-neutral-200 pt-1.5 text-sm font-bold text-neutral-900">
              <span>TỔNG CHI</span>
              <span className="font-mono">{formatVND(preview.totals.totalExpense)}</span>
            </div>
          </div>

          {/* 2. Per-member session settlement (neutral text color for Chênh lệch) */}
          <div className="space-y-1 border-b border-dashed border-neutral-300 pb-3">
            <div className="grid grid-cols-12 pb-1 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
              <span className="col-span-5">Chốt buổi này</span>
              <span className="col-span-3 text-right">Phải chịu</span>
              <span className="col-span-4 text-right">Chênh lệch</span>
            </div>
            <div className="divide-y divide-neutral-100">
              {billLines.map((l) => (
                <div key={l.memberId} className="grid grid-cols-12 items-center py-1.5">
                  <div className="col-span-5 min-w-0 pr-1 font-semibold text-neutral-900 truncate">
                    {l.name}
                    {l.headCount > 1 && (
                      <span className="ml-1 text-[10px] font-normal text-neutral-500">({l.headCount})</span>
                    )}
                  </div>
                  <div className="col-span-3 text-right font-mono text-[11px] text-neutral-600">
                    {formatVND(l.totalCharge)}
                  </div>
                  <div className="col-span-4 text-right font-mono font-semibold text-neutral-700">
                    {l.netDelta === 0 ? '0₫' : formatVND(l.netDelta, { signed: true })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 3. Unpaid Members List (Top 3 highlighted) */}
          <div className="space-y-1.5 border-b border-dashed border-neutral-300 pb-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-red-600">
              Chưa thanh toán
            </p>
            {debtors.length === 0 ? (
              <p className="text-xs font-medium text-emerald-600">Tất cả đã thanh toán đủ</p>
            ) : (
              <div className="space-y-1.5">
                {debtors.map((d, idx) => {
                  const isTop3 = idx < 3;
                  const rowCls =
                    idx === 0
                      ? 'rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5'
                      : idx === 1
                      ? 'rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1.5'
                      : idx === 2
                      ? 'rounded-lg border border-orange-200 bg-orange-50/70 px-2.5 py-1.5'
                      : 'px-1 py-1';
                  const badgeCls =
                    idx === 0
                      ? 'bg-red-600 text-white'
                      : idx === 1
                      ? 'bg-rose-600 text-white'
                      : idx === 2
                      ? 'bg-orange-500 text-white'
                      : 'bg-neutral-200 text-neutral-600';

                  return (
                    <div key={d.id} className={`flex items-center justify-between gap-2 ${rowCls}`}>
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${badgeCls}`}>
                          {idx + 1}
                        </span>
                        <span className={`truncate text-neutral-900 ${isTop3 ? 'font-bold' : 'font-medium'}`}>
                          {d.name}
                        </span>
                      </div>
                      <span className={`shrink-0 font-mono text-red-600 ${isTop3 ? 'font-bold' : 'font-semibold'}`}>
                        {formatVND(-(d.current_balance ?? 0))}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 4. Top Đại Gia (Surplus Balance, Top 3 highlighted) */}
          <div className="space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-600">
              Top đại gia
            </p>
            {creditors.length === 0 ? (
              <p className="text-xs text-neutral-500">Chưa có</p>
            ) : (
              <div className="space-y-1.5">
                {creditors.map((c, idx) => {
                  const isTop3 = idx < 3;
                  const rowCls =
                    idx === 0
                      ? 'rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5'
                      : idx === 1
                      ? 'rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5'
                      : idx === 2
                      ? 'rounded-lg border border-orange-200 bg-orange-50/70 px-2.5 py-1.5'
                      : 'px-1 py-1';
                  const badgeCls =
                    idx === 0
                      ? 'bg-amber-500 text-white'
                      : idx === 1
                      ? 'bg-slate-500 text-white'
                      : idx === 2
                      ? 'bg-orange-500 text-white'
                      : 'bg-neutral-200 text-neutral-600';

                  return (
                    <div key={c.id} className={`flex items-center justify-between gap-2 ${rowCls}`}>
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${badgeCls}`}>
                          {idx + 1}
                        </span>
                        <span className={`truncate text-neutral-900 ${isTop3 ? 'font-bold' : 'font-medium'}`}>
                          {c.name}
                        </span>
                      </div>
                      <span className={`shrink-0 font-mono text-emerald-600 ${isTop3 ? 'font-bold' : 'font-semibold'}`}>
                        +{formatVND(c.current_balance ?? 0)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Action Buttons: Copy Image & Download/Share Image */}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={copyImage} disabled={exporting}>
          <Share2 className="h-4 w-4" /> {exporting ? 'Đang tạo...' : 'Sao chép ảnh'}
        </Button>
        <Button onClick={downloadImage} disabled={exporting}>
          <Download className="h-4 w-4" /> {exporting ? 'Đang tạo...' : 'Tải ảnh Bill'}
        </Button>
      </div>
    </Card>
  );
}

function ExpenseModal({
  open,
  onClose,
  sessionId,
  members,
  defaults,
  editing,
  onOptimisticSave,
  onSaved,
  onError,
}: {
  open: boolean;
  onClose: () => void;
  sessionId: number;
  members: Member[];
  defaults: DefaultsConfig;
  editing: SessionExpense | null;
  onOptimisticSave: (exp: SessionExpense, isEdit: boolean) => void;
  onSaved: (data: SessionDetailData) => void;
  onError: () => void;
}) {
  const { toast } = useToast();
  const [category, setCategory] = useState<ExpenseCategory>('COURT');
  const [amount, setAmount] = useState('');
  const [payerType, setPayerType] = useState<PayerType>('FUND');
  const [payerMemberId, setPayerMemberId] = useState<string>('');
  const [allocationRule, setAllocationRule] = useState<AllocationRule>('EQUAL_ALL_ATTENDED');
  const [targetMemberId, setTargetMemberId] = useState<string>('');
  const [customMemberIds, setCustomMemberIds] = useState<number[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setCategory(editing.category);
      setAmount(String(editing.amount));
      setPayerType(editing.payer_type);
      setPayerMemberId(editing.payer_member_id ? String(editing.payer_member_id) : '');
      setAllocationRule(editing.allocation_rule);
      try {
        const cfg = JSON.parse(editing.allocation_config_json || '{}');
        setTargetMemberId(cfg.member_id ? String(cfg.member_id) : '');
        setCustomMemberIds(Array.isArray(cfg.member_ids) ? cfg.member_ids : []);
      } catch {
        setTargetMemberId('');
        setCustomMemberIds([]);
      }
      setNote(editing.note || '');
    } else {
      setCategory('COURT');
      setAmount(defaults.court_price ? String(defaults.court_price) : '');
      setPayerType('FUND');
      setPayerMemberId(members[0] ? String(members[0].id) : '');
      setAllocationRule('EQUAL_ALL_ATTENDED');
      setTargetMemberId(members[0] ? String(members[0].id) : '');
      setCustomMemberIds([]);
      setNote('');
    }
  }, [open, editing, defaults, members]);

  const onChangeCategory = (cat: ExpenseCategory) => {
    setCategory(cat);
    if (!editing) {
      if (cat === 'COURT') {
        if (defaults.court_price) setAmount(String(defaults.court_price));
      } else if (cat === 'SHUTTLE') {
        if (defaults.shuttle_price) setAmount(String(defaults.shuttle_price));
      } else {
        setAmount('');
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const intAmount = Math.round(Number(amount.replace(/[^\d]/g, '')));
    if (!Number.isFinite(intAmount) || intAmount < 0) {
      toast('Số tiền không hợp lệ', 'error');
      return;
    }
    const allocation_config: Record<string, any> = {};
    if (category === 'OTHER') {
      if (allocationRule === 'SPECIFIC_MEMBER') allocation_config.member_id = Number(targetMemberId);
      if (allocationRule === 'EQUAL_CUSTOM') allocation_config.member_ids = customMemberIds;
    }
    const derivedTitle = CATEGORY_META[category].label;
    const rule: AllocationRule =
      category === 'OTHER'
        ? allocationRule
        : category === 'COURT'
        ? 'EQUAL_PLAYERS'
        : category === 'SHUTTLE'
        ? 'SHUTTLE_RULE'
        : category === 'FOOD'
        ? 'EQUAL_FOOD'
        : 'DRINK_BY_ITEM';
    const payerId = payerType === 'MEMBER' ? Number(payerMemberId) : null;
    const payerName = payerId ? members.find((m) => m.id === payerId)?.name || null : null;

    const optimisticExp: SessionExpense = {
      id: editing ? editing.id : -Date.now(),
      session_id: sessionId,
      category,
      title: derivedTitle,
      amount: intAmount,
      payer_type: payerType,
      payer_member_id: payerId,
      payer_member_name: payerName,
      allocation_rule: rule,
      allocation_config_json: JSON.stringify(allocation_config),
      note: note.trim() || null,
    };

    const payload = {
      category,
      title: derivedTitle,
      amount: intAmount,
      payer_type: payerType,
      payer_member_id: payerId,
      allocation_rule: category === 'OTHER' ? allocationRule : undefined,
      allocation_config,
      note: note.trim() || null,
    };

    // Instant 0ms close + optimistic UI update; sync to server in background
    onOptimisticSave(optimisticExp, Boolean(editing));

    const req = editing
      ? api.put<SessionDetailData>(`/api/admin/sessions/${sessionId}/expenses/${editing.id}`, payload)
      : api.post<SessionDetailData>(`/api/admin/sessions/${sessionId}/expenses`, payload);

    req
      .then((res) => onSaved(res))
      .catch((err: any) => {
        toast(err.message || 'Không lưu được khoản chi', 'error');
        onError();
      });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Chỉnh sửa khoản chi' : 'Thêm khoản chi buổi đánh'}
      subtitle="Mỗi khoản chi gắn duy nhất 1 nguồn trả (Quỹ hoặc Thành viên ứng)."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="Loại chi phí">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(
              [
                { id: 'COURT', label: 'Tiền sân' },
                { id: 'SHUTTLE', label: 'Tiền cầu' },
                { id: 'FOOD', label: 'Ăn uống' },
                { id: 'OTHER', label: 'Khác' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeCategory(opt.id)}
                className={`h-11 rounded-xl border px-3 text-sm font-medium transition-colors cursor-pointer ${
                  category === opt.id
                    ? 'border-primary bg-accent text-accent-foreground font-semibold'
                    : 'border-border bg-card text-foreground hover:bg-muted'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </Field>

        <Field label="Số tiền (VNĐ)">
          <MoneyInput
            value={amount}
            onValueChange={setAmount}
            required
            placeholder="240.000"
          />
        </Field>

        <Field label="Nguồn thanh toán">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setPayerType('FUND')}
              className={`rounded-xl border px-3 py-2.5 text-sm font-medium cursor-pointer ${
                payerType === 'FUND' ? 'border-primary bg-accent text-accent-foreground' : 'border-border bg-card text-foreground'
              }`}
            >
              Quỹ chi trực tiếp
            </button>
            <button
              type="button"
              onClick={() => setPayerType('MEMBER')}
              className={`rounded-xl border px-3 py-2.5 text-sm font-medium cursor-pointer ${
                payerType === 'MEMBER' ? 'border-primary bg-accent text-accent-foreground' : 'border-border bg-card text-foreground'
              }`}
            >
              Thành viên ứng tiền
            </button>
          </div>
        </Field>

        {payerType === 'MEMBER' && (
          <Field label="Người ứng tiền" hint="Không làm giảm tiền thực tế quỹ cho đến khi Admin hoàn tiền.">
            <Select value={payerMemberId} onChange={(e) => setPayerMemberId(e.target.value)} required>
              {members.map((m) => {
                const bal = m.current_balance ?? m.balance ?? 0;
                return (
                  <option key={m.id} value={m.id}>
                    {m.name} - {bal > 0 ? '+' : ''}
                    {bal.toLocaleString('vi-VN')}₫
                  </option>
                );
              })}
            </Select>
          </Field>
        )}

        {category === 'OTHER' && (
          <div className="space-y-3 rounded-xl border border-border bg-muted/40 p-3">
            <Field label="Quy tắc phân bổ chi phí khác">
              <Select value={allocationRule} onChange={(e) => setAllocationRule(e.target.value as AllocationRule)}>
                <option value="EQUAL_ALL_ATTENDED">Chia đều tất cả người có mặt</option>
                <option value="EQUAL_PLAYERS">Chia đều người đánh cầu</option>
                <option value="EQUAL_FOOD">Chia đều người ăn uống</option>
                <option value="EQUAL_CUSTOM">Chia đều nhóm thành viên tự chọn</option>
                <option value="SPECIFIC_MEMBER">Gắn riêng cho 1 thành viên</option>
                <option value="FUND_ABSORBED">Quỹ chịu chung (không chia)</option>
              </Select>
            </Field>

            {allocationRule === 'SPECIFIC_MEMBER' && (
              <Field label="Thành viên chịu khoản này">
                <Select value={targetMemberId} onChange={(e) => setTargetMemberId(e.target.value)} required>
                  {members.map((m) => {
                    const bal = m.current_balance ?? m.balance ?? 0;
                    return (
                      <option key={m.id} value={m.id}>
                        {m.name} - {bal > 0 ? '+' : ''}
                        {bal.toLocaleString('vi-VN')}₫
                      </option>
                    );
                  })}
                </Select>
              </Field>
            )}

            {allocationRule === 'EQUAL_CUSTOM' && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">Chọn các thành viên chia ({customMemberIds.length})</label>
                <div className="flex flex-wrap gap-1.5">
                  {members.map((m) => {
                    const checked = customMemberIds.includes(m.id);
                    return (
                      <button
                        type="button"
                        key={m.id}
                        onClick={() =>
                          setCustomMemberIds((prev) =>
                            checked ? prev.filter((id) => id !== m.id) : [...prev, m.id]
                          )
                        }
                        className={`rounded-full border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                          checked ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground'
                        }`}
                      >
                        {m.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        <Field label="Ghi chú (tùy chọn)">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="VD: 2 ống cầu Hải Yến..." />
        </Field>

        <div className="flex gap-2 pt-2">
          <Button type="button" variant="outline" className="flex-1" onClick={onClose}>
            Hủy
          </Button>
          <Button type="submit" className="flex-1" disabled={saving}>
            {saving ? 'Đang lưu...' : 'Lưu khoản chi'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function DrinkModal({
  open,
  onClose,
  sessionId,
  members,
  defaults,
  drinkExpenses,
  onOptimisticSave,
  onSaved,
  onError,
}: {
  open: boolean;
  onClose: () => void;
  sessionId: number;
  members: Member[];
  defaults: DefaultsConfig;
  drinkExpenses: SessionExpense[];
  onOptimisticSave: (drink: any, newDrinkExp: SessionExpense | null) => void;
  onSaved: (data: SessionDetailData) => void;
  onError: () => void;
}) {
  const { toast } = useToast();
  const catalog = defaults.drink_catalog?.length
    ? defaults.drink_catalog
    : [
        { name: 'Nước suối', unit_price: 10000 },
        { name: 'Revive / Pocari', unit_price: 15000 },
      ];

  const [memberId, setMemberId] = useState('');
  const [drinkName, setDrinkName] = useState(catalog[0].name);
  const [unitPrice, setUnitPrice] = useState(String(catalog[0].unit_price));
  const [quantity, setQuantity] = useState(1);
  const [payerType, setPayerType] = useState<PayerType>('FUND');
  const [payerMemberId, setPayerMemberId] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setMemberId(members[0] ? String(members[0].id) : '');
      setDrinkName(catalog[0].name);
      setUnitPrice(String(catalog[0].unit_price));
      setQuantity(1);
      setPayerType('FUND');
      setPayerMemberId(members[0] ? String(members[0].id) : '');
    }
  }, [open, members]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberId) return toast('Chọn thành viên uống nước', 'error');

    const mId = Number(memberId);
    const qty = Number(quantity);
    const price = Math.round(Number(unitPrice.replace(/[^\d]/g, '') || 0));
    const lineAmount = qty * price;
    const existingExp = drinkExpenses[0] || null;
    const tempExpId = existingExp ? existingExp.id : -Date.now();
    const payerId = payerType === 'MEMBER' ? Number(payerMemberId) : null;

    const newDrinkExp: SessionExpense | null = existingExp
      ? null
      : {
          id: tempExpId,
          session_id: sessionId,
          category: 'DRINK',
          title: 'Nước uống',
          amount: lineAmount,
          payer_type: payerType,
          payer_member_id: payerId,
          payer_member_name: payerId ? members.find((m) => m.id === payerId)?.name || null : null,
          allocation_rule: 'DRINK_BY_ITEM',
          allocation_config_json: '{}',
        };

    const optimisticDrink = {
      id: -Date.now() - 1,
      session_id: sessionId,
      expense_id: tempExpId,
      member_id: mId,
      member_name: members.find((m) => m.id === mId)?.name || '',
      drink_name: drinkName.trim(),
      quantity: qty,
      unit_price: price,
      amount: lineAmount,
      recorded_at: new Date().toISOString(),
    };

    onOptimisticSave(optimisticDrink, newDrinkExp);

    api
      .post<SessionDetailData>(`/api/admin/sessions/${sessionId}/drinks`, {
        expense_id: existingExp?.id || null,
        member_id: mId,
        drink_name: drinkName.trim(),
        quantity: qty,
        unit_price: price,
        payer_type: payerType,
        payer_member_id: payerId,
      })
      .then((res) => onSaved(res))
      .catch((err: any) => {
        toast(err.message || 'Không lưu được nước uống', 'error');
        onError();
      });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Ghi nhận nước uống theo chai"
      subtitle="Đơn giá được lưu cố định tại thời điểm ghi nhận (không bị đổi khi sửa bảng giá sau này)."
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Thành viên uống">
          <Select value={memberId} onChange={(e) => setMemberId(e.target.value)} required>
            {members.map((m) => {
              const bal = m.current_balance ?? m.balance ?? 0;
              return (
                <option key={m.id} value={m.id}>
                  {m.name} - {bal > 0 ? '+' : ''}
                  {bal.toLocaleString('vi-VN')}₫
                </option>
              );
            })}
          </Select>
        </Field>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">Chọn nhanh loại nước</label>
          <div className="flex flex-wrap gap-1.5">
            {catalog.map((c) => (
              <button
                type="button"
                key={c.name}
                onClick={() => {
                  setDrinkName(c.name);
                  setUnitPrice(String(c.unit_price));
                }}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                  drinkName === c.name ? 'border-primary bg-accent text-accent-foreground' : 'border-border bg-card text-foreground'
                }`}
              >
                {c.name} · {formatVND(c.unit_price)}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Tên nước">
            <Input value={drinkName} onChange={(e) => setDrinkName(e.target.value)} required />
          </Field>
          <Field label="Đơn giá / chai (VNĐ)">
            <MoneyInput
              value={unitPrice}
              onValueChange={setUnitPrice}
              required
            />
          </Field>
        </div>

        <Field label="Số lượng chai">
          <div className="flex items-center gap-3">
            <Button type="button" variant="secondary" size="icon" onClick={() => setQuantity((q) => Math.max(1, q - 1))}>
              <Minus className="h-4 w-4" />
            </Button>
            <span className="w-10 text-center font-mono text-lg font-bold">{quantity}</span>
            <Button type="button" variant="secondary" size="icon" onClick={() => setQuantity((q) => q + 1)}>
              <Plus className="h-4 w-4" />
            </Button>
            <div className="ml-auto text-right">
              <p className="text-[11px] text-muted-foreground">Thành tiền</p>
              <Amount value={quantity * Math.round(Number(unitPrice || 0))} className="text-base font-bold text-primary" />
            </div>
          </div>
        </Field>

        {drinkExpenses.length === 0 && (
          <div className="rounded-xl border border-border bg-muted/40 p-3 space-y-2">
            <p className="text-xs font-medium text-foreground">Tự tạo khoản chi "Nước uống" do ai trả?</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPayerType('FUND')}
                className={`rounded-lg border px-2 py-2 text-xs font-medium cursor-pointer ${payerType === 'FUND' ? 'border-primary bg-accent text-accent-foreground' : 'border-border bg-card'}`}
              >
                Quỹ chi
              </button>
              <button
                type="button"
                onClick={() => setPayerType('MEMBER')}
                className={`rounded-lg border px-2 py-2 text-xs font-medium cursor-pointer ${payerType === 'MEMBER' ? 'border-primary bg-accent text-accent-foreground' : 'border-border bg-card'}`}
              >
                Thành viên ứng
              </button>
            </div>
            {payerType === 'MEMBER' && (
              <Select value={payerMemberId} onChange={(e) => setPayerMemberId(e.target.value)}>
                {members.map((m) => {
                  const bal = m.current_balance ?? m.balance ?? 0;
                  return (
                    <option key={m.id} value={m.id}>
                      {m.name} - {bal > 0 ? '+' : ''}
                      {bal.toLocaleString('vi-VN')}₫
                    </option>
                  );
                })}
              </Select>
            )}
          </div>
        )}

        <div className="flex gap-2 pt-2">
          <Button type="button" variant="outline" className="flex-1" onClick={onClose}>Hủy</Button>
          <Button type="submit" className="flex-1" disabled={saving}>
            {saving ? 'Đang lưu...' : 'Thêm nước uống'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function AdjustSessionModal({
  open,
  onClose,
  data,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  data: SessionDetailData;
  onSaved: (updated: SessionDetailData) => void;
}) {
  const { toast } = useToast();
  const [adjTab, setAdjTab] = useState<'expenses' | 'court' | 'food'>('expenses');
  const [adjExpandedCourt, setAdjExpandedCourt] = useState<Record<number, boolean>>({});
  const [adjExpandedFood, setAdjExpandedFood] = useState<Record<number, boolean>>({});
  const [reason, setReason] = useState('');
  const [maleX2, setMaleX2] = useState(Boolean(data.session.shuttle_male_x2));
  const [courtState, setCourtState] = useState<
    Record<number, { present: boolean; guest_male_count: number; guest_female_count: number; guest_unspecified_count: number }>
  >({});
  const [foodState, setFoodState] = useState<Record<number, { present: boolean; guest_count: number }>>({});
  const [expenses, setExpenses] = useState<
    Array<{
      id: number;
      category: ExpenseCategory;
      title: string;
      amountStr: string;
      payer_type: PayerType;
      payer_member_id: number | null;
      allocation_rule: AllocationRule;
      allocation_config: any;
      note: string;
    }>
  >([]);
  const [drinkItems, setDrinkItems] = useState<
    Array<{
      expense_id: number | null;
      member_id: number;
      member_name: string;
      drink_name: string;
      quantityStr: string;
      unitPriceStr: string;
      note: string;
    }>
  >([]);
  const [saving, setSaving] = useState(false);

  const activeMembers = data.members.filter(
    (m) =>
      m.is_active === 1 ||
      data.courtAttendance.some((a) => a.member_id === m.id) ||
      data.foodAttendance.some((a) => a.member_id === m.id)
  );

  // Only reset form when modal opens (never wipe user typing on background rerenders)
  useEffect(() => {
    if (!open) return;
    setAdjTab('expenses');
    setAdjExpandedCourt({});
    setAdjExpandedFood({});
    setReason('');
    setMaleX2(Boolean(data.session.shuttle_male_x2));

    const cMap: Record<number, { present: boolean; guest_male_count: number; guest_female_count: number; guest_unspecified_count: number }> = {};
    for (const r of data.courtAttendance) {
      if (r.present) {
        cMap[r.member_id] = {
          present: true,
          guest_male_count: r.guest_male_count || 0,
          guest_female_count: r.guest_female_count || 0,
          guest_unspecified_count: r.guest_unspecified_count || 0,
        };
      }
    }
    setCourtState(cMap);

    const fMap: Record<number, { present: boolean; guest_count: number }> = {};
    for (const r of data.foodAttendance) {
      if (r.present) {
        fMap[r.member_id] = { present: true, guest_count: r.guest_count || 0 };
      }
    }
    setFoodState(fMap);

    setExpenses(
      data.expenses.map((e) => ({
        id: e.id,
        category: e.category,
        title: e.title,
        amountStr: String(e.amount),
        payer_type: e.payer_type,
        payer_member_id: e.payer_member_id || null,
        allocation_rule: e.allocation_rule,
        allocation_config: (() => {
          try { return JSON.parse(e.allocation_config_json || '{}'); } catch { return {}; }
        })(),
        note: e.note || '',
      }))
    );
    setDrinkItems(
      data.drinkItems.map((d) => ({
        expense_id: d.expense_id || null,
        member_id: d.member_id,
        member_name: d.member_name || '',
        drink_name: d.drink_name,
        quantityStr: String(d.quantity),
        unitPriceStr: String(d.unit_price),
        note: d.note || '',
      }))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const courtCountTotal = Object.values(courtState).reduce(
    (s, r) => (r.present ? s + 1 + r.guest_male_count + r.guest_female_count + r.guest_unspecified_count : s),
    0
  );
  const foodCountTotal = Object.values(foodState).reduce(
    (s, r) => (r.present ? s + 1 + r.guest_count : s),
    0
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) {
      toast('Vui lòng nhập lý do điều chỉnh (tối thiểu 3 ký tự)', 'error');
      return;
    }

    const mappedCourt = Object.entries(courtState)
      .filter(([, v]) => v.present)
      .map(([id, v]) => ({
        member_id: Number(id),
        present: true,
        guest_male_count: v.guest_male_count,
        guest_female_count: v.guest_female_count,
        guest_unspecified_count: v.guest_unspecified_count,
      }));

    const mappedFood = Object.entries(foodState)
      .filter(([, v]) => v.present)
      .map(([id, v]) => ({
        member_id: Number(id),
        present: true,
        guest_count: v.guest_count,
      }));

    const mappedDrinks = drinkItems.map((d) => {
      const qty = Math.max(1, Math.round(Number(d.quantityStr || 1)));
      const price = Math.max(0, Math.round(Number(d.unitPriceStr || 0)));
      return {
        expense_id: d.expense_id,
        member_id: d.member_id,
        drink_name: d.drink_name,
        quantity: qty,
        unit_price: price,
        note: d.note || null,
      };
    });

    const mappedExpenses = expenses.map((exp) => {
      if (exp.category === 'DRINK' && mappedDrinks.length > 0) {
        const linkedTotal = mappedDrinks
          .filter((d) => d.expense_id === exp.id)
          .reduce((s, d) => s + d.quantity * d.unit_price, 0);
        return {
          id: exp.id,
          category: exp.category,
          title: exp.title,
          amount: linkedTotal,
          payer_type: exp.payer_type,
          payer_member_id: exp.payer_member_id,
          allocation_rule: exp.allocation_rule,
          allocation_config: exp.allocation_config,
          note: exp.note,
        };
      }
      return {
        id: exp.id,
        category: exp.category,
        title: exp.title,
        amount: Math.max(0, Math.round(Number(exp.amountStr || 0))),
        payer_type: exp.payer_type,
        payer_member_id: exp.payer_member_id,
        allocation_rule: exp.allocation_rule,
        allocation_config: exp.allocation_config,
        note: exp.note,
      };
    });

    setSaving(true);
    toast('Đang ghi điều chỉnh...', 'info');
    try {
      const updated = await api.post<SessionDetailData>(`/api/admin/sessions/${data.session.id}/adjust`, {
        reason: reason.trim(),
        shuttle_male_x2: maleX2,
        courtAttendance: mappedCourt,
        foodAttendance: mappedFood,
        expenses: mappedExpenses,
        drinkItems: mappedDrinks,
      });
      onSaved(updated);
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Điều chỉnh sau chốt (v${data.session.settlement_version + 1})`}
      subtitle="Bút toán cũ giữ nguyên. Hệ thống ghi phần chênh lệch và lưu nhật ký."
      fullScreenOnMobile
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Lý do điều chỉnh (bắt buộc)">
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            placeholder="VD: Bổ sung thêm người đánh / sửa tiền cầu..."
            className="min-h-[68px]"
          />
        </Field>

        {/* Sub-tabs inside Adjust Modal */}
        <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-muted/60 p-1">
          {[
            { id: 'expenses', label: `Chi phí (${expenses.length})` },
            { id: 'court', label: `Sân (${courtCountTotal})` },
            { id: 'food', label: `Ăn (${foodCountTotal})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setAdjTab(t.id as any)}
              className={`rounded-lg py-2 text-xs font-medium transition-colors cursor-pointer ${
                adjTab === t.id ? 'bg-card text-primary shadow-xs' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {adjTab === 'expenses' && (
          <div className="space-y-3">
            <label className="flex items-center gap-2.5 rounded-xl border border-border bg-muted/40 p-3 text-sm cursor-pointer">
              <input type="checkbox" checked={maleX2} onChange={(e) => setMaleX2(e.target.checked)} className="h-4 w-4 accent-primary" />
              <span>Áp dụng Nam x2 tiền cầu</span>
            </label>

            <div className="space-y-2.5">
              {expenses.map((exp, idx) => {
                const isDrinkLinked = exp.category === 'DRINK' && drinkItems.some((d) => d.expense_id === exp.id);
                const drinkSum = isDrinkLinked
                  ? drinkItems
                      .filter((d) => d.expense_id === exp.id)
                      .reduce((s, d) => s + Math.max(1, Number(d.quantityStr || 0)) * Math.max(0, Number(d.unitPriceStr || 0)), 0)
                  : 0;
                return (
                  <div key={exp.id} className="space-y-2 rounded-xl border border-border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        {CATEGORY_META[exp.category].label}
                        {exp.note ? ` · ${exp.note}` : ''}
                      </span>
                      {isDrinkLinked && (
                        <Amount value={drinkSum} className="font-mono text-sm font-bold text-primary" />
                      )}
                    </div>
                    {!isDrinkLinked && (
                      <MoneyInput
                        value={exp.amountStr}
                        onValueChange={(digits) => {
                          setExpenses((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, amountStr: digits } : item))
                          );
                        }}
                        placeholder="0"
                        className="text-right font-semibold"
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {drinkItems.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-foreground">Chi tiết nước uống:</p>
                {drinkItems.map((d, idx) => (
                  <div key={idx} className="space-y-2 rounded-xl border border-border bg-muted/30 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">{d.member_name}</span>
                      <span className="text-muted-foreground">{d.drink_name}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Input
                        type="text"
                        inputMode="numeric"
                        value={d.quantityStr}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/[^\d]/g, '');
                          setDrinkItems((prev) =>
                            prev.map((it, i) => (i === idx ? { ...it, quantityStr: digits } : it))
                          );
                        }}
                        className="h-10 w-16 text-center font-mono"
                        aria-label="Số chai"
                      />
                      <span className="text-muted-foreground">×</span>
                      <div className="flex-1 min-w-0">
                        <MoneyInput
                          value={d.unitPriceStr}
                          onValueChange={(digits) => {
                            setDrinkItems((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, unitPriceStr: digits } : it))
                            );
                          }}
                          className="h-10 text-right"
                          aria-label="Đơn giá"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {adjTab === 'court' && (() => {
          const checkedCourt = activeMembers.filter((m) => Boolean(courtState[m.id]?.present));
          const uncheckedCourt = activeMembers.filter((m) => !courtState[m.id]?.present);

          const renderAdjCourt = (m: Member) => {
            const cur = courtState[m.id] || {
              present: false,
              guest_male_count: 0,
              guest_female_count: 0,
              guest_unspecified_count: 0,
            };
            const totalGuests = cur.guest_male_count + cur.guest_female_count + cur.guest_unspecified_count;
            const headCount = cur.present ? 1 + totalGuests : 0;
            const isGuestOpen = Boolean(adjExpandedCourt[m.id]);

            const setPresent = (val: boolean) =>
              setCourtState((prev) => ({
                ...prev,
                [m.id]: val
                  ? { ...cur, present: true }
                  : { present: false, guest_male_count: 0, guest_female_count: 0, guest_unspecified_count: 0 },
              }));

            return (
              <div
                key={m.id}
                className={`rounded-xl border p-3 transition-colors ${
                  cur.present ? 'border-primary/35 bg-accent/25' : 'border-border bg-card'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={cur.present}
                      onChange={() => setPresent(!cur.present)}
                      className="h-5 w-5 shrink-0 rounded accent-primary cursor-pointer"
                    />
                    <button
                      type="button"
                      disabled={cur.present}
                      onClick={() => setPresent(true)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left disabled:cursor-default cursor-pointer"
                    >
                      <Avatar name={m.name} color={m.avatar_color} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">{m.name}</p>
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <span>{m.gender === 'MALE' ? 'Nam' : 'Nữ'}</span>
                          {cur.present && maleX2 && (
                            <span className="text-primary font-medium">
                              · {(m.gender === 'MALE' ? 2 : 1) + cur.guest_male_count * 2 + cur.guest_female_count + cur.guest_unspecified_count} phần
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  </div>

                  {cur.present && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setAdjExpandedCourt((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium cursor-pointer ${
                          isGuestOpen || totalGuests > 0
                            ? 'border-primary/40 bg-primary/10 text-primary'
                            : 'border-border bg-card text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        <span>{totalGuests > 0 ? `+${totalGuests}` : 'Khách'}</span>
                      </button>
                      <Badge tone="primary">{headCount}ng</Badge>
                    </div>
                  )}
                </div>

                {cur.present && (isGuestOpen || cur.guest_unspecified_count > 0) && (
                  <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 animate-[expand-in_0.16s_ease-out]">
                    <div className="flex items-center gap-1">
                      <span className="text-xs font-medium text-foreground">Nam</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCourtState((p) => ({
                            ...p,
                            [m.id]: { ...cur, guest_male_count: Math.max(0, cur.guest_male_count - 1) },
                          }))
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-md bg-secondary text-foreground hover:bg-border cursor-pointer"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-5 text-center font-mono text-sm font-semibold">{cur.guest_male_count}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCourtState((p) => ({
                            ...p,
                            [m.id]: { ...cur, guest_male_count: cur.guest_male_count + 1 },
                          }))
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary hover:bg-primary/20 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <span className="text-xs font-medium text-foreground">Nữ</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCourtState((p) => ({
                            ...p,
                            [m.id]: { ...cur, guest_female_count: Math.max(0, cur.guest_female_count - 1) },
                          }))
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-md bg-secondary text-foreground hover:bg-border cursor-pointer"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-5 text-center font-mono text-sm font-semibold">{cur.guest_female_count}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCourtState((p) => ({
                            ...p,
                            [m.id]: { ...cur, guest_female_count: cur.guest_female_count + 1 },
                          }))
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary hover:bg-primary/20 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          };

          return (
            <div className="space-y-4">
              {checkedCourt.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-primary">
                    Đã điểm danh ({checkedCourt.length})
                  </p>
                  {checkedCourt.map(renderAdjCourt)}
                </div>
              )}
              {uncheckedCourt.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Chưa điểm danh ({uncheckedCourt.length})
                  </p>
                  {uncheckedCourt.map(renderAdjCourt)}
                </div>
              )}
            </div>
          );
        })()}

        {adjTab === 'food' && (() => {
          const checkedFood = activeMembers.filter((m) => Boolean(foodState[m.id]?.present));
          const playedNotFood = activeMembers.filter(
            (m) => !foodState[m.id]?.present && Boolean(courtState[m.id]?.present)
          );
          const othersNotFood = activeMembers.filter(
            (m) => !foodState[m.id]?.present && !courtState[m.id]?.present
          );

          const renderAdjFood = (m: Member) => {
            const cur = foodState[m.id] || { present: false, guest_count: 0 };
            const played = Boolean(courtState[m.id]?.present);
            const isGuestOpen = Boolean(adjExpandedFood[m.id]);

            const setPresent = (val: boolean) =>
              setFoodState((prev) => ({
                ...prev,
                [m.id]: val ? { ...cur, present: true } : { present: false, guest_count: 0 },
              }));

            return (
              <div
                key={m.id}
                className={`rounded-xl border p-3 transition-colors ${
                  cur.present ? 'border-positive/35 bg-positive-soft/60' : 'border-border bg-card'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={cur.present}
                      onChange={() => setPresent(!cur.present)}
                      className="h-5 w-5 shrink-0 rounded accent-primary cursor-pointer"
                    />
                    <button
                      type="button"
                      disabled={cur.present}
                      onClick={() => setPresent(true)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left disabled:cursor-default cursor-pointer"
                    >
                      <Avatar name={m.name} color={m.avatar_color} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">{m.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {played ? 'Có đánh cầu' : 'Chỉ đi ăn'}
                        </p>
                      </div>
                    </button>
                  </div>

                  {cur.present && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setAdjExpandedFood((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium cursor-pointer ${
                          isGuestOpen || cur.guest_count > 0
                            ? 'border-positive/40 bg-positive/10 text-positive'
                            : 'border-border bg-card text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        <span>{cur.guest_count > 0 ? `+${cur.guest_count}` : 'Khách'}</span>
                      </button>
                      <Badge tone="positive">{1 + cur.guest_count}ng</Badge>
                    </div>
                  )}
                </div>

                {cur.present && isGuestOpen && (
                  <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 animate-[expand-in_0.16s_ease-out]">
                    <span className="text-xs font-medium text-foreground">Khách ăn đi cùng</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setFoodState((p) => ({
                            ...p,
                            [m.id]: { ...cur, guest_count: Math.max(0, cur.guest_count - 1) },
                          }))
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-md bg-secondary text-foreground hover:bg-border cursor-pointer"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-6 text-center font-mono text-sm font-semibold">{cur.guest_count}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setFoodState((p) => ({
                            ...p,
                            [m.id]: { ...cur, guest_count: cur.guest_count + 1 },
                          }))
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-md bg-positive/15 text-positive cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          };

          return (
            <div className="space-y-4">
              {checkedFood.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-positive">
                    Đã chọn ăn ({checkedFood.length})
                  </p>
                  {checkedFood.map(renderAdjFood)}
                </div>
              )}
              {playedNotFood.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-primary">
                    Có đánh cầu · Chưa chọn ăn ({playedNotFood.length})
                  </p>
                  {playedNotFood.map(renderAdjFood)}
                </div>
              )}
              {othersNotFood.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Thành viên khác ({othersNotFood.length})
                  </p>
                  {othersNotFood.map(renderAdjFood)}
                </div>
              )}
            </div>
          );
        })()}

        <div className="flex gap-2 pt-2">
          <Button type="button" variant="outline" className="flex-1" onClick={onClose}>Hủy</Button>
          <Button type="submit" className="flex-1" disabled={saving}>
            {saving ? 'Đang ghi điều chỉnh...' : 'Ghi nhận điều chỉnh'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
