import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  Database,
  Download,
  History,
  KeyRound,
  Save,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  LogOut,
} from 'lucide-react';
import { api } from '../api';
import type { AppSettings, DrinkCatalogItem } from '../types';
import { useAuth } from '../context/AuthContext';
import { formatDateTime } from '../format';
import { Amount } from '../components/Amount';
import { Badge, Button, Card, Field, Input, MoneyInput, useToast } from '../components/ui';

interface IntegrityReport {
  sqliteOk: boolean;
  foreignKeysOk: boolean;
  accountingOk: boolean;
  ledgerEntryCount: number;
  fundCashBalance: number;
  totalReceivable: number;
  totalPayable: number;
  netFundEquity: number;
  checkedAt: string;
}

interface AuditLogRow {
  id: number;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  actor: string;
  reason?: string | null;
  created_at: string;
}

export function SettingsPage({ onLoggedOut }: { onLoggedOut: () => void }) {
  const { admin, logout } = useAuth();
  const { toast } = useToast();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [backups, setBackups] = useState<Array<{ fileName: string; size: number; createdAt: string }>>([]);

  // Password form
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');

  // Drink catalog editor
  const [newDrinkName, setNewDrinkName] = useState('');
  const [newDrinkPrice, setNewDrinkPrice] = useState('15000');

  const load = useCallback(async () => {
    try {
      const [sRes, iRes, aRes, bRes] = await Promise.all([
        api.get<{ settings: AppSettings }>('/api/admin/settings'),
        api.get<IntegrityReport>('/api/admin/integrity-check'),
        api.get<{ logs: AuditLogRow[] }>('/api/admin/audit-logs?limit=40'),
        api.get<{ backups: Array<{ fileName: string; size: number; createdAt: string }> }>('/api/admin/backups'),
      ]);
      setSettings(sRes.settings);
      setIntegrity(iRes);
      setAuditLogs(aRes.logs);
      setBackups(bRes.backups);
    } catch (e: any) {
      toast(e.message || 'Không tải được cài đặt', 'error');
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const saveKey = async (key: keyof AppSettings, value: any) => {
    try {
      const res = await api.put<{ settings: AppSettings }>(`/api/admin/settings/${key}`, value);
      setSettings(res.settings);
      toast('Đã lưu cài đặt', 'success');
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const handleBackup = async () => {
    try {
      const res = await api.post('/api/admin/backup');
      toast(`Đã tạo bản sao lưu: ${res.backup.fileName}`, 'success');
      load();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/api/auth/change-password', { currentPassword: curPw, newPassword: newPw });
      setCurPw('');
      setNewPw('');
      toast('Đã đổi mật khẩu Admin thành công', 'success');
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const addDrink = () => {
    if (!settings || !newDrinkName.trim()) return;
    const item: DrinkCatalogItem = { name: newDrinkName.trim(), unit_price: Math.max(0, Math.round(Number(newDrinkPrice || 0))) };
    const nextList = [...(settings.defaults.drink_catalog || []), item];
    setSettings({ ...settings, defaults: { ...settings.defaults, drink_catalog: nextList } });
    setNewDrinkName('');
  };

  const removeDrink = (idx: number) => {
    if (!settings) return;
    const nextList = (settings.defaults.drink_catalog || []).filter((_, i) => i !== idx);
    setSettings({ ...settings, defaults: { ...settings.defaults, drink_catalog: nextList } });
  };

  if (!settings) {
    return <Card className="h-64 animate-pulse bg-muted/50" />;
  }

  return (
    <div className="space-y-4">
      {/* Admin Account Bar */}
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <p className="text-xs text-muted-foreground">Đang đăng nhập quản trị</p>
          <p className="text-sm font-bold text-foreground">
            {admin?.displayName} <span className="font-mono text-xs font-normal text-muted-foreground">(@{admin?.username})</span>
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            await logout();
            toast('Đã đăng xuất Admin', 'info');
            onLoggedOut();
          }}
        >
          <LogOut className="h-4 w-4" /> Đăng xuất
        </Button>
      </Card>

      {/* Integrity Check */}
      {integrity && (
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <ShieldCheck className="h-4 w-4 text-primary" /> Kiểm tra toàn vẹn sổ quỹ &amp; DB
            </h2>
            <Badge tone={integrity.sqliteOk && integrity.foreignKeysOk && integrity.accountingOk ? 'positive' : 'negative'}>
              {integrity.sqliteOk && integrity.foreignKeysOk && integrity.accountingOk ? (
                <><CheckCircle2 className="h-3.5 w-3.5" /> An toàn</>
              ) : (
                <><AlertTriangle className="h-3.5 w-3.5" /> Cần kiểm tra</>
              )}
            </Badge>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <div className="rounded-lg bg-muted/50 p-2.5">
              <p className="text-muted-foreground">SQLite Integrity</p>
              <p className="font-semibold text-foreground">{integrity.sqliteOk ? 'OK' : 'Lỗi'}</p>
            </div>
            <div className="rounded-lg bg-muted/50 p-2.5">
              <p className="text-muted-foreground">Foreign Keys</p>
              <p className="font-semibold text-foreground">{integrity.foreignKeysOk ? 'OK' : 'Lỗi'}</p>
            </div>
            <div className="rounded-lg bg-muted/50 p-2.5">
              <p className="text-muted-foreground">Cân đối Ledger</p>
              <p className="font-semibold text-foreground">{integrity.accountingOk ? 'Khớp 100%' : 'Lệch'}</p>
            </div>
            <div className="rounded-lg bg-muted/50 p-2.5">
              <p className="text-muted-foreground">Số bút toán</p>
              <p className="font-mono font-semibold text-foreground">{integrity.ledgerEntryCount}</p>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Kiểm tra lúc {formatDateTime(integrity.checkedAt)} · Quỹ thực tế: <Amount value={integrity.fundCashBalance} /> · Tài sản ròng: <Amount value={integrity.netFundEquity} />
          </p>
        </Card>
      )}

      {/* Backup & Export */}
      <Card className="p-4 space-y-3">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <Database className="h-4 w-4 text-primary" /> Sao lưu &amp; Xuất dữ liệu
        </h2>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={handleBackup}>
            <Database className="h-4 w-4" /> Tạo bản sao lưu trên máy chủ
          </Button>
          <a href="/api/admin/backup/download">
            <Button size="sm" variant="outline"><Download className="h-4 w-4" /> Tải SQLite (.sqlite)</Button>
          </a>
          <a href="/api/admin/export/json">
            <Button size="sm" variant="outline"><Download className="h-4 w-4" /> Tải JSON đầy đủ</Button>
          </a>
          <a href="/api/admin/export/csv/ledger">
            <Button size="sm" variant="outline"><Download className="h-4 w-4" /> Sổ quỹ CSV</Button>
          </a>
          <a href="/api/admin/export/csv/members">
            <Button size="sm" variant="outline"><Download className="h-4 w-4" /> Công nợ CSV</Button>
          </a>
        </div>
        {backups.length > 0 && (
          <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs space-y-1">
            <p className="font-medium text-foreground">Bản sao lưu gần đây ({backups.length}):</p>
            {backups.slice(0, 5).map((b) => (
              <div key={b.fileName} className="flex justify-between gap-2 font-mono text-[11px] text-muted-foreground">
                <span className="truncate">{b.fileName}</span>
                <span>{(b.size / 1024).toFixed(1)} KB</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Club Info & Default Prices */}
      <Card className="p-4 space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Thông tin nhóm &amp; Đơn giá gợi ý</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Tên nhóm / CLB">
            <Input
              value={settings.club_info.name || ''}
              onChange={(e) => setSettings({ ...settings, club_info: { ...settings.club_info, name: e.target.value } })}
            />
          </Field>
          <Field label="Sân mặc định">
            <Input
              value={settings.club_info.default_location || ''}
              onChange={(e) => setSettings({ ...settings, club_info: { ...settings.club_info, default_location: e.target.value } })}
            />
          </Field>
        </div>
        <Button size="sm" onClick={() => saveKey('club_info', settings.club_info)}>
          <Save className="h-4 w-4" /> Lưu thông tin nhóm
        </Button>

        <hr className="border-border my-2" />

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Tiền sân gợi ý (VNĐ)">
            <MoneyInput
              value={settings.defaults.court_price || 0}
              onValueChange={(digits) => setSettings({ ...settings, defaults: { ...settings.defaults, court_price: Number(digits || 0) } })}
            />
          </Field>
          <Field label="Tiền cầu gợi ý (VNĐ)">
            <MoneyInput
              value={settings.defaults.shuttle_price || 0}
              onValueChange={(digits) => setSettings({ ...settings, defaults: { ...settings.defaults, shuttle_price: Number(digits || 0) } })}
            />
          </Field>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-foreground">Bảng giá nước uống mặc định (không ảnh hưởng lịch sử cũ)</p>
          {(settings.defaults.drink_catalog || []).map((d, idx) => (
            <div key={idx} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs">
              <span className="font-medium text-foreground">{d.name}</span>
              <div className="flex items-center gap-2">
                <Amount value={d.unit_price} className="font-semibold" />
                <button onClick={() => removeDrink(idx)} className="text-negative cursor-pointer">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
          <div className="flex gap-2">
            <Input value={newDrinkName} onChange={(e) => setNewDrinkName(e.target.value)} placeholder="Tên loại nước..." />
            <MoneyInput value={newDrinkPrice} onValueChange={setNewDrinkPrice} className="w-32" />
            <Button type="button" variant="outline" size="icon" onClick={addDrink} aria-label="Thêm">
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <Button size="sm" onClick={() => saveKey('defaults', settings.defaults)}>
          <Save className="h-4 w-4" /> Lưu đơn giá mặc định
        </Button>
      </Card>

      {/* Bank Info for VietQR */}
      <Card className="p-4 space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Tài khoản nhận quỹ (tạo mã VietQR tự động)</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Mã BIN ngân hàng (VietQR)" hint="VD: 970436 (VCB), 970415 (Vietin), 970422 (MB), 970407 (TCB)">
            <Input
              value={settings.bank_info.bank_bin || ''}
              onChange={(e) => setSettings({ ...settings, bank_info: { ...settings.bank_info, bank_bin: e.target.value } })}
              placeholder="970422"
            />
          </Field>
          <Field label="Tên ngân hàng">
            <Input
              value={settings.bank_info.bank_name || ''}
              onChange={(e) => setSettings({ ...settings, bank_info: { ...settings.bank_info, bank_name: e.target.value } })}
              placeholder="MB Bank"
            />
          </Field>
          <Field label="Số tài khoản">
            <Input
              value={settings.bank_info.account_number || ''}
              onChange={(e) => setSettings({ ...settings, bank_info: { ...settings.bank_info, account_number: e.target.value } })}
              placeholder="0123456789"
            />
          </Field>
          <Field label="Tên chủ tài khoản">
            <Input
              value={settings.bank_info.account_name || ''}
              onChange={(e) => setSettings({ ...settings, bank_info: { ...settings.bank_info, account_name: e.target.value } })}
              placeholder="NGUYEN VAN A"
            />
          </Field>
        </div>
        <Button size="sm" onClick={() => saveKey('bank_info', settings.bank_info)}>
          <Save className="h-4 w-4" /> Lưu thông tin ngân hàng
        </Button>
      </Card>

      {/* Change password */}
      <Card className="p-4 space-y-3">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <KeyRound className="h-4 w-4 text-primary" /> Đổi mật khẩu Admin
        </h2>
        <form onSubmit={handleChangePassword} className="grid gap-3 sm:grid-cols-2">
          <Input
            type="password"
            value={curPw}
            onChange={(e) => setCurPw(e.target.value)}
            placeholder="Mật khẩu hiện tại"
            required
          />
          <Input
            type="password"
            value={newPw}
            onChange={(e) => setNewPw(e.target.value)}
            placeholder="Mật khẩu mới (>= 8 ký tự)"
            required
          />
          <div className="sm:col-span-2">
            <Button type="submit" size="sm" variant="outline">Cập nhật mật khẩu</Button>
          </div>
        </form>
      </Card>

      {/* Audit Log */}
      <Card className="p-4 space-y-3">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <History className="h-4 w-4 text-primary" /> Nhật ký hệ thống (Audit Log - bất biến)
        </h2>
        <div className="max-h-72 overflow-y-auto divide-y divide-border rounded-lg border border-border">
          {auditLogs.map((log) => (
            <div key={log.id} className="flex items-start justify-between gap-2 px-3 py-2 text-xs">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="neutral">{log.action}</Badge>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {log.entity_type}#{log.entity_id || '-'}
                  </span>
                </div>
                {log.reason && <p className="mt-0.5 text-foreground">{log.reason}</p>}
              </div>
              <div className="shrink-0 text-right text-[10px] text-muted-foreground">
                <p className="font-medium text-foreground">{log.actor}</p>
                <p>{formatDateTime(log.created_at)}</p>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
