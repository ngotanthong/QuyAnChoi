import { formatVND } from '../format';

export function Amount({
  value,
  signed = false,
  colored = false,
  className = '',
}: {
  value: number;
  signed?: boolean;
  colored?: boolean;
  className?: string;
}) {
  const num = Math.round(Number(value || 0));
  let colorCls = '';
  if (colored) {
    if (num > 0) colorCls = 'text-positive';
    else if (num < 0) colorCls = 'text-negative';
    else colorCls = 'text-muted-foreground';
  }
  return (
    <span className={`font-mono tabular-nums ${colorCls} ${className}`}>
      {formatVND(num, { signed })}
    </span>
  );
}

export function BalanceLabel({ balance }: { balance: number }) {
  if (balance > 0) {
    return <span className="text-xs font-medium text-positive">Quỹ nợ thành viên</span>;
  }
  if (balance < 0) {
    return <span className="text-xs font-medium text-negative">Còn nợ quỹ</span>;
  }
  return <span className="text-xs font-medium text-muted-foreground">Cân bằng</span>;
}
