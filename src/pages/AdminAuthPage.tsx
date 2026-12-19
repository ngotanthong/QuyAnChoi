import React, { useState } from 'react';
import { ShieldCheck, Lock, ArrowLeft } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Button, Card, Field, Input, useToast } from '../components/ui';

export function AdminAuthPage({ onSuccess, onBack }: { onSuccess: () => void; onBack: () => void }) {
  const { needsSetup, login, setup } = useAuth();
  const { toast } = useToast();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (needsSetup) {
      if (password.length < 8) {
        setError('Mật khẩu tối thiểu 8 ký tự.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Mật khẩu nhập lại không khớp.');
        return;
      }
    }
    setSubmitting(true);
    try {
      if (needsSetup) {
        await setup(username.trim(), password, displayName.trim() || username.trim());
        toast('Đã thiết lập tài khoản Admin thành công!', 'success');
      } else {
        await login(username.trim(), password);
        toast('Đăng nhập Admin thành công!', 'success');
      }
      onSuccess();
    } catch (err: any) {
      setError(err.message || 'Thao tác thất bại.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md space-y-4 py-4">
      <button
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground cursor-pointer"
      >
        <ArrowLeft className="h-4 w-4" /> Quay lại chế độ xem
      </button>

      <Card className="p-6">
        <div className="mb-5 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            {needsSetup ? <ShieldCheck className="h-7 w-7" /> : <Lock className="h-7 w-7" />}
          </div>
          <h1 className="text-xl font-bold text-foreground">
            {needsSetup ? 'Thiết lập Admin lần đầu' : 'Đăng nhập Admin'}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {needsSetup
              ? 'Tạo tài khoản quản trị duy nhất để bảo vệ dữ liệu quỹ cầu lông. Thành viên khác vẫn xem công khai không cần đăng nhập.'
              : 'Chỉ Admin mới có quyền tạo buổi đánh, điểm danh, nhập chi phí và ghi nhận giao dịch tài chính.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <Field label="Tên đăng nhập" hint={needsSetup ? 'Chữ không dấu, số, dấu chấm hoặc gạch dưới.' : undefined}>
            <Input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              placeholder="vd: admin"
              required
            />
          </Field>

          {needsSetup && (
            <Field label="Tên hiển thị (tùy chọn)">
              <Input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="vd: Thủ quỹ CLB"
              />
            </Field>
          )}

          <Field label="Mật khẩu" hint={needsSetup ? 'Tối thiểu 8 ký tự.' : undefined}>
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={needsSetup ? 'new-password' : 'current-password'}
              placeholder="••••••••"
              required
            />
          </Field>

          {needsSetup && (
            <Field label="Nhập lại mật khẩu">
              <Input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="••••••••"
                required
              />
            </Field>
          )}

          {error && (
            <div className="rounded-lg border border-negative/30 bg-negative-soft px-3 py-2 text-xs font-medium text-negative">
              {error}
            </div>
          )}

          <Button type="submit" size="lg" className="w-full" disabled={submitting}>
            {submitting ? 'Đang xử lý...' : needsSetup ? 'Tạo tài khoản Admin' : 'Đăng nhập'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
