import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, Share2, X, Crown, Trophy, Sparkles, HeartHandshake } from 'lucide-react';
import { renderSummaryBlob, type WrappedSummaryCard } from '../summaryImage';
import { formatVND } from '../format';
import { Avatar, Button, useToast } from './ui';
import { trackEvent } from '../identity';

const SEEN_STORAGE_KEY = 'qcl_seen_summaries';

export function getSeenSummaryKeys(): string[] {
  try {
    const raw = localStorage.getItem(SEEN_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function markSummaryKeySeen(key: string): void {
  try {
    const next = Array.from(new Set([...getSeenSummaryKeys(), key])).slice(-40);
    localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

const CARD_GRADIENTS: Record<WrappedSummaryCard['period'], string> = {
  week: 'from-blue-700 via-blue-900 to-slate-950',
  month: 'from-emerald-700 via-teal-900 to-slate-950',
  '6m': 'from-violet-700 via-purple-900 to-slate-950',
  '12m': 'from-amber-600 via-orange-900 to-neutral-950',
};

const BADGE_STYLES: Record<WrappedSummaryCard['period'], string> = {
  week: 'bg-blue-400/20 text-blue-100 border-blue-300/30',
  month: 'bg-emerald-400/20 text-emerald-100 border-emerald-300/30',
  '6m': 'bg-purple-400/20 text-purple-100 border-purple-300/30',
  '12m': 'bg-amber-400/20 text-amber-100 border-amber-300/30',
};

export function WrappedSummaryModal({
  open,
  cards,
  initialIndex = 0,
  onClose,
}: {
  open: boolean;
  cards: WrappedSummaryCard[];
  initialIndex?: number;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [activeIdx, setActiveIdx] = useState(initialIndex);
  const [busyMode, setBusyMode] = useState<'share' | 'download' | null>(null);

  useEffect(() => {
    if (!open || cards.length === 0) return;
    const clamped = Math.min(Math.max(0, initialIndex), cards.length - 1);
    setActiveIdx(clamped);
    const el = scrollerRef.current;
    if (el) {
      requestAnimationFrame(() => {
        el.scrollTo({ left: clamped * el.clientWidth, behavior: 'instant' as ScrollBehavior });
      });
    }
    markSummaryKeySeen(cards[clamped].key);
    trackEvent('view_summary', cards[clamped].key, { period: cards[clamped].period });
  }, [open, cards, initialIndex]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open || cards.length === 0) return null;

  const activeCard = cards[activeIdx] || cards[0];

  const handleScroll = () => {
    const el = scrollerRef.current;
    if (!el || el.clientWidth === 0) return;
    const idx = Math.round(el.scrollLeft / el.clientWidth);
    if (idx !== activeIdx && idx >= 0 && idx < cards.length) {
      setActiveIdx(idx);
      markSummaryKeySeen(cards[idx].key);
      trackEvent('view_summary', cards[idx].key, { period: cards[idx].period });
    }
  };

  const goTo = (idx: number) => {
    const el = scrollerRef.current;
    if (!el) return;
    const target = Math.min(Math.max(0, idx), cards.length - 1);
    el.scrollTo({ left: target * el.clientWidth, behavior: 'smooth' });
    setActiveIdx(target);
    markSummaryKeySeen(cards[target].key);
  };

  const handleDownload = async () => {
    setBusyMode('download');
    try {
      const blob = await renderSummaryBlob(activeCard);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tom-tat-${activeCard.period}-${activeCard.startDate}.png`;
      a.click();
      URL.revokeObjectURL(url);
      trackEvent('share_summary', activeCard.key, { mode: 'download' });
      toast('Đã tải ảnh tóm tắt về máy!', 'success');
    } catch {
      toast('Không tạo được ảnh tóm tắt.', 'error');
    } finally {
      setBusyMode(null);
    }
  };

  const handleShare = async () => {
    setBusyMode('share');
    try {
      const blob = await renderSummaryBlob(activeCard);
      const fileName = `tom-tat-${activeCard.period}-${activeCard.startDate}.png`;
      const file = new File([blob], fileName, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `${activeCard.badge} - ${activeCard.label}`,
          text: `Chia sẻ vào nhóm ${activeCard.clubName} nhé!`,
        });
        trackEvent('share_summary', activeCard.key, { mode: 'share' });
        return;
      }
      // Fallback: download image
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      trackEvent('share_summary', activeCard.key, { mode: 'download_fallback' });
      toast('Đã tải ảnh! Gửi vào nhóm Đập hụt ngay nhé.', 'success');
    } catch (e: any) {
      if (e?.name !== 'AbortError') {
        toast('Không chia sẻ được ảnh.', 'error');
      }
    } finally {
      setBusyMode(null);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex h-dvh w-screen flex-col items-center justify-center overflow-y-auto bg-black/75 p-3 pt-safe pb-safe backdrop-blur-md animate-[modal-backdrop-in_0.16s_ease-out] sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Tóm tắt định kỳ"
    >
      {/* Top Bar */}
      <div className="mb-3 flex w-full max-w-md items-center justify-between text-white">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Sparkles className="h-4 w-4 text-amber-300" />
          <span>
            Tóm tắt {activeIdx + 1}/{cards.length}
          </span>
          {cards.length > 1 && (
            <span className="text-[11px] font-normal text-white/65">· Lướt ngang để xem tiếp</span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 cursor-pointer"
          aria-label="Đóng"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Swipeable Carousel Container */}
      <div className="relative w-full max-w-md">
        {cards.length > 1 && activeIdx > 0 && (
          <button
            type="button"
            onClick={() => goTo(activeIdx - 1)}
            className="hidden sm:flex absolute top-1/2 -left-12 z-10 h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 cursor-pointer"
            aria-label="Thẻ trước"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        {cards.length > 1 && activeIdx < cards.length - 1 && (
          <button
            type="button"
            onClick={() => goTo(activeIdx + 1)}
            className="hidden sm:flex absolute top-1/2 -right-12 z-10 h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 cursor-pointer"
            aria-label="Thẻ sau"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}

        <div
          ref={scrollerRef}
          onScroll={handleScroll}
          className="flex w-full snap-x snap-mandatory overflow-x-auto rounded-3xl scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {cards.map((card) => (
            <div key={card.key} className="w-full shrink-0 snap-center">
              <div
                className={`relative flex min-h-[500px] max-h-[68dvh] flex-col overflow-y-auto rounded-3xl bg-gradient-to-b ${CARD_GRADIENTS[card.period]} p-5 text-white shadow-2xl border border-white/15`}
              >
                {/* Header */}
                <div className="text-center">
                  <span
                    className={`inline-block rounded-full border px-3 py-1 text-[10px] font-bold tracking-widest ${BADGE_STYLES[card.period]}`}
                  >
                    {card.badge}
                  </span>
                  <h2 className="mt-2.5 text-2xl font-extrabold tracking-tight">{card.label}</h2>
                  <p className="mt-0.5 text-xs text-white/70">
                    {card.scope === 'personal' && card.personal
                      ? `${card.personal.name} · CLB ${card.clubName}`
                      : `CLB Cầu Lông ${card.clubName}`}
                  </p>
                </div>

                {card.scope === 'personal' && card.personal ? (
                  <>
                    {/* Personal 2x2 KPIs */}
                    <div className="mt-5 grid grid-cols-2 gap-2.5">
                      <div className="rounded-2xl border border-white/15 bg-white/10 p-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-white/65">Buổi bạn đánh</p>
                        <p className="mt-1 font-mono text-xl font-extrabold">{card.personal.sessionsPlayed}</p>
                        <p className="text-[10px] text-white/60">
                          {card.personal.attendanceRank
                            ? `Hạng #${card.personal.attendanceRank} CLB`
                            : `trên ${card.totals.sessionsCount} buổi`}
                        </p>
                      </div>
                      <div className="rounded-2xl border border-white/15 bg-white/10 p-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-white/65">Đã đóng quỹ</p>
                        <p className="mt-1 font-mono text-base font-extrabold">
                          {formatVND(card.personal.periodContributed)}
                        </p>
                        <p className="text-[10px] text-white/60">trong kỳ này</p>
                      </div>
                      <div className="rounded-2xl border border-white/15 bg-white/10 p-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-white/65">Khách dẫn theo</p>
                        <p className="mt-1 font-mono text-xl font-extrabold">{card.personal.guestsBrought}</p>
                        <p className="text-[10px] text-white/60">lượt giao lưu</p>
                      </div>
                      <div className="rounded-2xl border border-white/15 bg-white/10 p-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-white/65">Tổng buổi CLB</p>
                        <p className="mt-1 font-mono text-xl font-extrabold">{card.totals.sessionsCount}</p>
                        <p className="text-[10px] text-white/60">{card.totals.totalPlayers} lượt ra sân</p>
                      </div>
                    </div>

                    {card.personal.topBuddy && (
                      <div className="mt-4 flex items-center justify-between gap-2 rounded-2xl border border-white/15 bg-white/10 p-3.5">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Avatar name={card.personal.topBuddy.name} color={card.personal.topBuddy.avatar_color} size="md" />
                          <div className="min-w-0">
                            <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-white/70">
                              <HeartHandshake className="h-3.5 w-3.5" /> Đối tác / cạ cứng
                            </p>
                            <p className="truncate text-sm font-bold">{card.personal.topBuddy.name}</p>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-xs font-bold text-white/90">
                          {card.personal.topBuddy.sharedSessions} buổi chung
                        </span>
                      </div>
                    )}

                    <p className="mt-4 rounded-2xl bg-white/10 px-3.5 py-3 text-center text-xs text-white/90">
                      Cảm ơn <span className="font-bold">{card.personal.name}</span> đã luôn đồng hành cùng{' '}
                      <span className="font-bold">{card.clubName}</span>!
                    </p>
                  </>
                ) : (
                  <>
                    {/* Group 2x2 KPIs */}
                    <div className="mt-5 grid grid-cols-2 gap-2.5">
                      <div className="rounded-2xl border border-white/15 bg-white/10 p-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-white/65">Buổi đánh</p>
                        <p className="mt-1 font-mono text-xl font-extrabold">{card.totals.sessionsCount}</p>
                        <p className="text-[10px] text-white/60">buổi đã chốt</p>
                      </div>
                      <div className="rounded-2xl border border-white/15 bg-white/10 p-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-white/65">Lượt ra sân</p>
                        <p className="mt-1 font-mono text-xl font-extrabold">{card.totals.totalPlayers}</p>
                        <p className="text-[10px] text-white/60">TV &amp; khách</p>
                      </div>
                      <div className="rounded-2xl border border-white/15 bg-white/10 p-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-white/65">Tổng chi phí</p>
                        <p className="mt-1 font-mono text-base font-extrabold">{formatVND(card.totals.totalExpense)}</p>
                        <p className="text-[10px] text-white/60">sân, cầu, ăn uống</p>
                      </div>
                      <div className="rounded-2xl border border-white/15 bg-white/10 p-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-white/65">Đã đóng quỹ</p>
                        <p className="mt-1 font-mono text-base font-extrabold">{formatVND(card.totals.totalContributed)}</p>
                        <p className="text-[10px] text-white/60">tổng thu quỹ</p>
                      </div>
                    </div>

                    {/* Top 3 Attendance */}
                    <div className="mt-4 rounded-2xl border border-white/15 bg-white/8 p-3.5">
                      <p className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-white/75">
                        <Trophy className="h-3.5 w-3.5 text-amber-300" /> Top chăm ra sân
                      </p>
                      {card.topAttendance.length === 0 ? (
                        <p className="text-xs text-white/60">Chưa có dữ liệu điểm danh.</p>
                      ) : (
                        <div className="space-y-2">
                          {card.topAttendance.map((m, idx) => (
                            <div key={m.id} className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                                    idx === 0
                                      ? 'bg-amber-500 text-white'
                                      : idx === 1
                                        ? 'bg-slate-400 text-white'
                                        : 'bg-orange-500 text-white'
                                  }`}
                                >
                                  {idx + 1}
                                </span>
                                <Avatar name={m.name} color={m.avatar_color} size="sm" />
                                <span className="truncate text-sm font-semibold">{m.name}</span>
                              </div>
                              <span className="shrink-0 font-mono text-xs font-bold text-white/90">
                                {m.sessionsPlayed} buổi
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Top Contributor */}
                    {card.topContributor && (
                      <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl border border-amber-300/35 bg-amber-400/15 px-3.5 py-2.5">
                        <div className="flex min-w-0 items-center gap-2">
                          <Crown className="h-4 w-4 shrink-0 text-amber-300" />
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-200">
                              Top đại gia đóng quỹ
                            </p>
                            <p className="truncate text-sm font-bold">{card.topContributor.name}</p>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-sm font-extrabold text-amber-300">
                          {formatVND(card.topContributor.totalContributed)}
                        </span>
                      </div>
                    )}
                  </>
                )}

                <p className="mt-auto pt-4 text-center text-[11px] text-white/60">
                  Gợi ý: Chia sẻ vào nhóm <span className="font-semibold text-white/90">{card.clubName}</span> ngay!
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Dots Indicator */}
      {cards.length > 1 && (
        <div className="mt-3 flex items-center justify-center gap-1.5">
          {cards.map((c, idx) => (
            <button
              key={c.key}
              type="button"
              onClick={() => goTo(idx)}
              className={`h-2 rounded-full transition-all cursor-pointer ${
                idx === activeIdx ? 'w-6 bg-white' : 'w-2 bg-white/35 hover:bg-white/60'
              }`}
              aria-label={`Xem ${c.label}`}
            />
          ))}
        </div>
      )}

      {/* Share & Download Actions */}
      <div className="mt-3 grid w-full max-w-md grid-cols-2 gap-2.5">
        <Button
          variant="outline"
          className="h-11 border-white/25 bg-white/10 text-white hover:bg-white/20"
          onClick={handleDownload}
          disabled={busyMode !== null}
        >
          <Download className="h-4 w-4" />
          <span>{busyMode === 'download' ? 'Đang tạo...' : 'Tải ảnh về'}</span>
        </Button>
        <Button
          className="h-11"
          onClick={handleShare}
          disabled={busyMode !== null}
        >
          <Share2 className="h-4 w-4" />
          <span>{busyMode === 'share' ? 'Đang mở...' : `Chia sẻ ngay`}</span>
        </Button>
      </div>
    </div>,
    document.body
  );
}
