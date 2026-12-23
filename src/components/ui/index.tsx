import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { X, CheckCircle2, AlertCircle, Info } from 'lucide-react';

// ==================== BUTTON ====================
interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'positive';
  size?: 'sm' | 'md' | 'lg' | 'icon';
}

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...props
}: ButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-all duration-150 active:scale-[0.97] select-none cursor-pointer disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const variants: Record<string, string> = {
    primary: 'bg-primary text-primary-foreground hover:bg-primary/90 shadow-xs',
    secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
    outline: 'border border-border bg-card text-foreground hover:bg-muted',
    ghost: 'text-foreground hover:bg-secondary',
    destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive/90 shadow-xs',
    positive: 'bg-positive text-white hover:opacity-90 shadow-xs',
  };
  const sizes: Record<string, string> = {
    sm: 'h-9 px-3 text-xs',
    md: 'h-11 px-4 text-sm',
    lg: 'h-12 px-5 text-base',
    icon: 'h-10 w-10 p-0',
  };
  return (
    <button className={`${base} ${variants[variant]} ${sizes[size]} ${className}`} {...props}>
      {children}
    </button>
  );
}

// ==================== CARD ====================
export function Card({ className = '', children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`rounded-xl border border-border bg-card text-card-foreground shadow-[0_1px_3px_0px_hsl(0_0%_0%/0.05)] transition-all duration-150 ${
        props.onClick ? 'active:scale-[0.99]' : ''
      } ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

// ==================== BADGE ====================
export function Badge({
  tone = 'neutral',
  className = '',
  children,
}: {
  tone?: 'primary' | 'positive' | 'negative' | 'warning' | 'neutral';
  className?: string;
  children: React.ReactNode;
}) {
  const styles: Record<string, string> = {
    primary: 'bg-accent text-accent-foreground border-primary/20',
    positive: 'bg-positive-soft text-positive border-positive/25',
    negative: 'bg-negative-soft text-negative border-negative/25',
    warning: 'bg-warning-soft text-warning border-warning/25',
    neutral: 'bg-secondary text-secondary-foreground border-border',
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${styles[tone]} ${className}`}>
      {children}
    </span>
  );
}

// ==================== INPUT / SELECT / TEXTAREA ====================
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label?: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      {label && <label className="block text-sm font-medium text-foreground">{label}</label>}
      {children}
      {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p className="text-xs text-negative font-medium">{error}</p>}
    </div>
  );
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className = '', ...props }, ref) => {
    const widthCls = /\bw-\S+/.test(className) ? '' : 'w-full';
    return (
      <input
        ref={ref}
        className={`h-11 ${widthCls} max-w-full min-w-0 box-border rounded-lg border border-input bg-card px-3 text-base sm:text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/25 disabled:opacity-50 ${className}`}
        {...props}
      />
    );
  }
);
Input.displayName = 'Input';

export function MoneyInput({
  value,
  onValueChange,
  className = '',
  placeholder = '0',
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: string | number;
  onValueChange: (digits: string) => void;
}) {
  const rawDigits = String(value ?? '').replace(/[^\d]/g, '');
  const formatted = rawDigits === '' ? '' : Number(rawDigits).toLocaleString('vi-VN');
  const widthCls = /\bw-\S+/.test(className) ? '' : 'w-full';

  return (
    <input
      type="text"
      inputMode="numeric"
      value={formatted}
      placeholder={placeholder}
      onChange={(e) => {
        const digits = e.target.value.replace(/[^\d]/g, '');
        onValueChange(digits);
      }}
      className={`h-11 ${widthCls} max-w-full min-w-0 box-border rounded-lg border border-input bg-card px-3 text-base sm:text-sm font-mono text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/25 disabled:opacity-50 ${className}`}
      {...props}
    />
  );
}

export function Select({ className = '', children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`h-11 w-full min-w-0 rounded-lg border border-input bg-card px-3 text-base sm:text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/25 disabled:opacity-50 ${className}`}
      {...props}
    >
      {children}
    </select>
  );
}

export function Textarea({ className = '', ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={`min-h-[84px] w-full min-w-0 rounded-lg border border-input bg-card p-3 text-base sm:text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/25 disabled:opacity-50 ${className}`}
      {...props}
    />
  );
}

// ==================== MODAL (iOS Safari safe!) ====================
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidth = 'max-w-lg',
  fullScreenOnMobile = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: string;
  fullScreenOnMobile?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className={`fixed inset-0 z-50 flex justify-center bg-black/50 backdrop-blur-[2px] animate-[modal-backdrop-in_0.16s_ease-out] ${
        fullScreenOnMobile ? 'items-stretch p-0 sm:items-center sm:p-4' : 'items-end p-0 sm:items-center sm:p-4'
      }`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`flex w-full ${maxWidth} flex-col overflow-hidden border-border bg-card shadow-xl animate-[modal-sheet-in_0.22s_cubic-bezier(0.16,1,0.3,1)] ${
          fullScreenOnMobile
            ? 'h-[100dvh] rounded-none border-0 sm:h-auto sm:max-h-[90dvh] sm:rounded-2xl sm:border'
            : 'max-h-[90dvh] rounded-t-2xl border sm:rounded-2xl'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5 ${
            fullScreenOnMobile ? 'pt-[max(0.875rem,env(safe-area-inset-top))]' : ''
          }`}
        >
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-lg font-bold tracking-tight text-foreground sm:text-xl">
              {title}
            </h3>
            {subtitle && (
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{subtitle}</p>
            )}
          </div>
          <button
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 pb-safe sm:px-5">{children}</div>
        {footer && (
          <div className="shrink-0 border-t border-border bg-muted/40 px-4 py-3 pb-safe sm:rounded-b-2xl sm:px-5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

// ==================== EMPTY STATE ====================
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/30 px-6 py-10 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-secondary text-muted-foreground">
        {icon}
      </div>
      <p className="text-sm font-semibold text-foreground">{title}</p>
      {description && <p className="mt-1 max-w-sm text-xs text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

// ==================== AVATAR ====================
export function Avatar({ name, color, size = 'md' }: { name: string; color?: string; size?: 'sm' | 'md' | 'lg' }) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  const text = parts.length > 1 ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase() : (parts[0] || '?').slice(0, 2).toUpperCase();
  const sizes = { sm: 'h-8 w-8 text-xs', md: 'h-10 w-10 text-sm', lg: 'h-12 w-12 text-base' };
  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${sizes[size]}`}
      style={{ backgroundColor: color || '#2563eb' }}
    >
      {text}
    </div>
  );
}

// ==================== TOAST ====================
type ToastItem = { id: number; type: 'success' | 'error' | 'info'; message: string };
const ToastCtx = createContext<{ toast: (message: string, type?: 'success' | 'error' | 'info') => void }>({
  toast: () => {},
});

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const toast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setItems((prev) => prev.filter((i) => i.id !== id));
    }, 3600);
  }, []);

  return (
    <ToastCtx.Provider value={{ toast }}>
      {children}
      <div className="pointer-events-none fixed top-4 right-4 left-4 z-[60] flex flex-col items-center gap-2 sm:left-auto sm:items-end">
        {items.map((item) => (
          <div
            key={item.id}
            className={`pointer-events-auto flex max-w-md items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium shadow-lg animate-[toast-in_0.22s_cubic-bezier(0.16,1,0.3,1)] ${
              item.type === 'success'
                ? 'border-positive/30 bg-card text-foreground'
                : item.type === 'error'
                ? 'border-negative/40 bg-card text-negative'
                : 'border-border bg-card text-foreground'
            }`}
          >
            {item.type === 'success' && <CheckCircle2 className="h-4 w-4 shrink-0 text-positive" />}
            {item.type === 'error' && <AlertCircle className="h-4 w-4 shrink-0 text-negative" />}
            {item.type === 'info' && <Info className="h-4 w-4 shrink-0 text-primary" />}
            <span>{item.message}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  return useContext(ToastCtx);
}
