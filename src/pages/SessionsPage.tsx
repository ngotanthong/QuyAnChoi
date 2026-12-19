import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Plus, Users, Utensils, MapPin, ChevronRight } from 'lucide-react';
import { api, ApiError } from '../api';
import type { DefaultsConfig, ClubInfo, SessionSummary } from '../types';
import { useAuth } from '../context/AuthContext';
import { formatWeekdayDate, todayISO } from '../format';
import { Amount } from '../components/Amount';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, Textarea, useToast } from '../components/ui';

export function SessionsPage({
  onOpenSession,
  openCreateTrigger,
  onClearTrigger,
}: {
  onOpenSession: (id: number) => void;
  openCreateTrigger?: number;
  onClearTrigger?: () => void;
}) {
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [filter, setFilter] = useState<'ALL' | 'DRAFT' | 'SETTLED'>('ALL');
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  const [clubDefaults, setClubDefaults] = useState<{ clubInfo: ClubInfo; defaults: DefaultsConfig }>({
    clubInfo: {},
    defaults: {},
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const url = filter === 'ALL' ? '/api/sessions' : `/api/sessions?status=${filter}`;
      const [sRes, oRes] = await Promise.all([
        api.get<{ sessions: SessionSummary[] }>(url),
        api.get<{ clubInfo: ClubInfo; defaults: DefaultsConfig }>('/api/overview'),
      ]);
      setSessions(sRes.sessions);
      setClubDefaults({ clubInfo: oRes.clubInfo, defaults: oRes.defaults });
    } catch (e: any) {
      toast(e.message || 'Lỗi tải danh sách buổi đánh', 'error');
    } finally {
      setLoading(false);
    }
  }, [filter, toast]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (openCreateTrigger && isAdmin) {
      setShowCreate(true);
      onClearTrigger?.();
    }
  }, [openCreateTrigger, isAdmin, onClearTrigger]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-xl border border-border bg-muted/60 p-1">
          {[
            { id: 'ALL', label: 'Tất cả' },
            { id: 'DRAFT', label: 'Đang mở' },
            { id: 'SETTLED', label: 'Đã chốt' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilter(tab.id as any)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                filter === tab.id ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {isAdmin && (
          <Button onClick={() => setShowCreate(true)}>
            <Plus className="h-4 w-4" /> Tạo buổi mới
          </Button>
        )}
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <Card key={i} className="h-24 animate-pulse bg-muted/50" />
          ))}
        </div>
      ) : sessions.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="h-6 w-6" />}
          title="Chưa có buổi đánh nào"
          description={isAdmin ? 'Tạo buổi đánh mới để điểm danh, nhập chi phí và chốt tiền.' : 'Chưa có buổi đánh nào được tạo.'}
          action={
            isAdmin ? (
              <Button size="sm" onClick={() => setShowCreate(true)}>
                <Plus className="h-4 w-4" /> Tạo buổi đánh
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-3">
          {sessions.map((s) => (
            <Card
              key={s.id}
              onClick={() => onOpenSession(s.id)}
              className="cursor-pointer p-4 transition-colors hover:border-primary/40 hover:bg-accent/20"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={s.status === 'SETTLED' ? 'primary' : 'warning'}>
                      {s.status === 'SETTLED' ? `Đã chốt v${s.settlement_version}` : 'Đang mở (Nháp)'}
                    </Badge>
                    {Boolean(s.shuttle_male_x2) && <Badge tone="neutral">Nam x2 cầu</Badge>}
                  </div>
                  <h3 className="text-base font-semibold text-foreground">{s.title}</h3>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>{formatWeekdayDate(s.play_date)}</span>
                    {s.start_time && (
                      <span>
                        {s.start_time}
                        {s.end_time ? ` – ${s.end_time}` : ''}
                      </span>
                    )}
                    {s.location && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" /> {s.location}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 pt-1 text-xs font-medium text-foreground">
                    <span className="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-0.5">
                      <Users className="h-3.5 w-3.5 text-primary" /> {s.total_players || 0} người đánh
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-0.5">
                      <Utensils className="h-3.5 w-3.5 text-positive" /> {s.total_diners || 0} người ăn
                    </span>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end justify-between gap-2">
                  <Amount value={s.total_expense || 0} className="text-base font-bold text-foreground" />
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <CreateSessionModal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        defaults={clubDefaults}
        onCreated={(id) => {
          setShowCreate(false);
          toast('Đã tạo buổi đánh mới', 'success');
          onOpenSession(id);
        }}
      />
    </div>
  );
}

function CreateSessionModal({
  open,
  onClose,
  defaults,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  defaults: { clubInfo: ClubInfo; defaults: DefaultsConfig };
  onCreated: (id: number) => void;
}) {
  const { toast } = useToast();
  const [playDate, setPlayDate] = useState(todayISO());
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [startTime, setStartTime] = useState('18:00');
  const [endTime, setEndTime] = useState('20:00');
  const [courtCount, setCourtCount] = useState(2);
  const [maleX2, setMaleX2] = useState(false);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      const today = todayISO();
      setPlayDate(today);
      const d = new Date(`${today}T00:00:00`);
      const wd = d.toLocaleDateString('vi-VN', { weekday: 'long' });
      const label = wd.charAt(0).toUpperCase() + wd.slice(1);
      setTitle(`Cầu lông ${label} (${today.slice(8, 10)}/${today.slice(5, 7)})`);
      setLocation(defaults.clubInfo.default_location || '');
      setStartTime(defaults.clubInfo.default_start_time || '18:00');
      setEndTime(defaults.clubInfo.default_end_time || '20:00');
      setCourtCount(2);
      setMaleX2(false);
      setNotes('');
    }
  }, [open, defaults]);

  const submit = async (e: React.FormEvent, confirmDuplicate = false) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await api.post<{ session: SessionSummary }>('/api/admin/sessions', {
        title,
        play_date: playDate,
        location,
        start_time: startTime,
        end_time: endTime,
        court_count: Number(courtCount) || 1,
        shuttle_male_x2: maleX2,
        notes,
        confirmDuplicate,
      });
      onCreated(res.session.id);
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 409 && err.data?.duplicate) {
        if (window.confirm(err.message)) {
          return submit(e, true);
        }
      } else {
        toast(err.message || 'Không thể tạo buổi đánh', 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tạo buổi đánh mới"
      subtitle="Buổi mới ở trạng thái Nháp — chỉ ghi sổ quỹ khi Admin xác nhận Chốt."
    >
      <form id="create-session-form" onSubmit={(e) => submit(e)} className="space-y-4">
        <Field label="Tên buổi đánh">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="VD: Cầu lông Thứ 6" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Ngày đánh">
            <Input type="date" value={playDate} onChange={(e) => setPlayDate(e.target.value)} required />
          </Field>
          <Field label="Số sân">
            <Input
              type="number"
              min={1}
              max={20}
              value={courtCount}
              onChange={(e) => setCourtCount(Number(e.target.value))}
            />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Giờ bắt đầu">
            <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </Field>
          <Field label="Giờ kết thúc">
            <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </Field>
        </div>
        <Field label="Địa điểm / Sân">
          <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="VD: Sân 1-2 CLB ABC" />
        </Field>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/40 p-3">
          <input
            type="checkbox"
            checked={maleX2}
            onChange={(e) => setMaleX2(e.target.checked)}
            className="mt-0.5 h-5 w-5 rounded accent-primary"
          />
          <div>
            <p className="text-sm font-medium text-foreground">Bật chế độ Nam x2 (chỉ áp dụng tiền cầu)</p>
            <p className="text-xs text-muted-foreground">Nam chịu 2 phần, Nữ chịu 1 phần tiền cầu. Tiền sân vẫn chia đều.</p>
          </div>
        </label>
        <Field label="Ghi chú (tùy chọn)">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="VD: Mang thêm 2 ống cầu mới..." />
        </Field>
        <div className="flex gap-2 pt-2">
          <Button type="button" variant="outline" className="flex-1" onClick={onClose}>
            Hủy
          </Button>
          <Button type="submit" className="flex-1" disabled={submitting}>
            {submitting ? 'Đang tạo...' : 'Tạo buổi đánh'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
