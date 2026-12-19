import { Copy, Check, QrCode } from 'lucide-react';
import { useState } from 'react';
import type { BankInfo } from '../types';
import { formatVND } from '../format';
import { Button, Modal, useToast } from './ui';

export function VietQRModal({
  open,
  onClose,
  bankInfo,
  memberName,
  amount,
}: {
  open: boolean;
  onClose: () => void;
  bankInfo: BankInfo;
  memberName: string;
  amount: number;
}) {
  const { toast } = useToast();
  const [copied, setCopied] = useState<string | null>(null);

  const hasBank = Boolean(bankInfo.bank_bin && bankInfo.account_number);
  const absAmount = Math.max(0, Math.round(Math.abs(amount)));
  const cleanName = memberName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .trim();
  const content = `${bankInfo.transfer_prefix || 'QCL'} ${cleanName}`.trim();

  const qrUrl = hasBank
    ? `https://img.vietqr.io/image/${encodeURIComponent(bankInfo.bank_bin!)}-${encodeURIComponent(
        bankInfo.account_number!
      )}-compact2.png?amount=${absAmount}&addInfo=${encodeURIComponent(content)}${
        bankInfo.account_name ? `&accountName=${encodeURIComponent(bankInfo.account_name)}` : ''
      }`
    : '';

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      toast(`Đã sao chép ${label}`, 'success');
      setTimeout(() => setCopied(null), 1500);
    } catch {
      toast('Không sao chép được', 'error');
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Chuyển khoản đóng quỹ" subtitle={memberName}>
      {!hasBank ? (
        <div className="flex flex-col items-center py-6 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-secondary text-muted-foreground">
            <QrCode className="h-6 w-6" />
          </div>
          <p className="text-sm font-medium text-foreground">Admin chưa cấu hình tài khoản ngân hàng</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Vào Cài đặt &gt; Thông tin ngân hàng để tự động tạo mã VietQR cho thành viên.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col items-center rounded-xl border border-border bg-white p-4">
            <img src={qrUrl} alt="Mã VietQR chuyển khoản" className="w-full max-w-[260px] rounded-lg" />
          </div>

          <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Ngân hàng</span>
              <span className="font-medium text-foreground">{bankInfo.bank_name || bankInfo.bank_bin}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Số tài khoản</span>
              <button
                onClick={() => copy('STK', bankInfo.account_number!)}
                className="inline-flex items-center gap-1.5 font-mono font-semibold text-primary cursor-pointer"
              >
                {bankInfo.account_number}
                {copied === 'STK' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
            {bankInfo.account_name && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Chủ TK</span>
                <span className="font-medium text-foreground">{bankInfo.account_name}</span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Số tiền</span>
              <button
                onClick={() => copy('số tiền', String(absAmount))}
                className="inline-flex items-center gap-1.5 font-mono font-bold text-negative cursor-pointer"
              >
                {formatVND(absAmount)}
                {copied === 'số tiền' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Nội dung CK</span>
              <button
                onClick={() => copy('nội dung', content)}
                className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-foreground cursor-pointer"
              >
                {content}
                {copied === 'nội dung' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          <p className="text-center text-xs text-muted-foreground">
            Sau khi chuyển khoản, Admin sẽ xác nhận và ghi nhận giao dịch đóng quỹ vào sổ quỹ.
          </p>
        </div>
      )}
      <div className="mt-4">
        <Button variant="outline" className="w-full" onClick={onClose}>
          Đóng
        </Button>
      </div>
    </Modal>
  );
}
