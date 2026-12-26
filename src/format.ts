import type { AllocationRule, ExpenseCategory, LedgerEntryType } from './types';

export function formatVND(value: number | undefined | null, opts?: { signed?: boolean; suffix?: boolean }): string {
  const num = Math.round(Number(value || 0));
  const abs = Math.abs(num).toLocaleString('vi-VN');
  const suffix = opts?.suffix === false ? '' : '₫';
  if (num < 0) return `-${abs}${suffix}`;
  if (opts?.signed && num > 0) return `+${abs}${suffix}`;
  return `${abs}${suffix}`;
}

export function formatShortVND(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(abs % 1_000_000 === 0 ? 0 : 1)}tr`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}k`;
  return `${sign}${abs}`;
}

const VN_TZ = 'Asia/Ho_Chi_Minh';

export function formatDate(dateStr: string | undefined | null): string {
  if (!dateStr) return '—';
  const d = dateStr.length === 10 ? new Date(`${dateStr}T00:00:00+07:00`) : parseUtcLikeDate(dateStr);
  if (!d || Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: VN_TZ,
  });
}

function parseUtcLikeDate(dateStr: string): Date | null {
  const s = dateStr.trim();
  if (!s) return null;
  // Already has explicit timezone (Z or +HH:MM / -HH:MM)
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  // SQLite datetime('now') format: "YYYY-MM-DD HH:MM:SS" (UTC)
  // or ISO without timezone: "YYYY-MM-DDTHH:MM:SS"
  const normalized = (s.includes('T') ? s : s.replace(' ', 'T')) + 'Z';
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDateTime(dateStr: string | undefined | null): string {
  if (!dateStr) return '—';
  const d = parseUtcLikeDate(dateStr);
  if (!d) return dateStr;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: VN_TZ,
  });
}

export function formatWeekdayDate(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00+07:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  const weekday = d.toLocaleDateString('vi-VN', { weekday: 'short', timeZone: VN_TZ });
  return `${weekday}, ${d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: VN_TZ })}`;
}

export function todayISO(): string {
  // Always return Vietnam (UTC+7) YYYY-MM-DD regardless of browser timezone
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: VN_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

export function initials(name: string): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export const CATEGORY_META: Record<ExpenseCategory, { label: string; colorClass: string }> = {
  COURT: { label: 'Tiền sân', colorClass: 'bg-primary/10 text-primary border-primary/20' },
  SHUTTLE: { label: 'Tiền cầu', colorClass: 'bg-warning-soft text-warning border-warning/25' },
  FOOD: { label: 'Ăn uống', colorClass: 'bg-positive-soft text-positive border-positive/25' },
  DRINK: { label: 'Nước uống', colorClass: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/20' },
  OTHER: { label: 'Chi phí khác', colorClass: 'bg-secondary text-secondary-foreground border-border' },
};

export const ALLOCATION_RULE_LABELS: Record<AllocationRule, string> = {
  EQUAL_PLAYERS: 'Chia đều người đánh cầu',
  SHUTTLE_RULE: 'Theo quy tắc tiền cầu (Nam x2 nếu bật)',
  EQUAL_FOOD: 'Chia đều người ăn uống',
  DRINK_BY_ITEM: 'Theo số chai × đơn giá từng người',
  EQUAL_ALL_ATTENDED: 'Chia đều tất cả người có mặt',
  EQUAL_CUSTOM: 'Chia đều nhóm tự chọn',
  SPECIFIC_MEMBER: 'Gắn riêng cho 1 thành viên',
  FUND_ABSORBED: 'Quỹ chịu chung (không chia cá nhân)',
};

export const LEDGER_TYPE_META: Record<LedgerEntryType, { label: string; short: string; tone: 'positive' | 'negative' | 'warning' | 'neutral' | 'primary' }> = {
  FUND_CONTRIBUTION: { label: 'Thu', short: 'Thu', tone: 'positive' },
  MEMBER_REFUND: { label: 'Chi (hoàn tiền)', short: 'Chi', tone: 'negative' },
  MEMBER_ADVANCE: { label: 'Chi (ứng tiền)', short: 'Ứng', tone: 'primary' },
  FUND_DIRECT_EXPENSE: { label: 'Chi', short: 'Chi', tone: 'negative' },
  SESSION_CHARGE: { label: 'Phí buổi', short: 'Phí buổi', tone: 'neutral' },
  FUND_INCOME_OTHER: { label: 'Thu', short: 'Thu', tone: 'positive' },
  FUND_EXPENSE_OTHER: { label: 'Chi', short: 'Chi', tone: 'negative' },
  ADJUSTMENT: { label: 'Điều chỉnh', short: 'ĐC', tone: 'warning' },
  REVERSAL: { label: 'Hoàn tác', short: 'Đảo', tone: 'negative' },
};

export function genIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
