import { useMemo, useState } from 'react';
import { Search, UserRound, Check } from 'lucide-react';
import { Avatar, Button, Modal } from './ui';
import type { VisitorIdentity } from '../identity';

interface MemberOption {
  id: number;
  name: string;
  nickname?: string | null;
  avatar_color: string;
  is_active: number;
}

export function IdentityModal({
  open,
  members,
  currentIdentity,
  onSelect,
  onClose,
  allowDismiss,
}: {
  open: boolean;
  members: MemberOption[];
  currentIdentity: VisitorIdentity | null;
  onSelect: (identity: VisitorIdentity) => void;
  onClose?: () => void;
  allowDismiss?: boolean;
}) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const active = members.filter((m) => m.is_active === 1);
    const q = query.trim().toLowerCase();
    if (!q) return active;
    return active.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        (m.nickname && m.nickname.toLowerCase().includes(q))
    );
  }, [members, query]);

  return (
    <Modal
      open={open}
      onClose={allowDismiss && onClose ? onClose : () => {}}
      title="Bạn là ai?"
      maxWidth="max-w-md"
    >
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Chọn tên của bạn để hệ thống ghi nhớ cho các lần vào sau (chỉ hỏi 1 lần).
        </p>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm tên thành viên..."
            className="h-11 w-full rounded-xl border border-input bg-background pr-3 pl-9 text-base text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
        </div>

        <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
          {filtered.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Không tìm thấy thành viên phù hợp.
            </p>
          ) : (
            filtered.map((m) => {
              const selected = currentIdentity?.memberId === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() =>
                    onSelect({
                      memberId: m.id,
                      memberName: m.name,
                      isGuest: false,
                    })
                  }
                  className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-primary bg-primary/8 text-foreground'
                      : 'border-border bg-card hover:bg-muted/60'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Avatar name={m.name} color={m.avatar_color} size="sm" />
                    <span className="truncate text-sm font-medium text-foreground">
                      {m.name}
                    </span>
                  </div>
                  {selected && <Check className="h-4 w-4 shrink-0 text-primary" />}
                </button>
              );
            })
          )}
        </div>

        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() =>
            onSelect({
              memberId: null,
              memberName: 'Khách',
              isGuest: true,
            })
          }
        >
          <UserRound className="h-4 w-4" />
          <span>Tôi là khách / Bỏ qua</span>
        </Button>
      </div>
    </Modal>
  );
}
