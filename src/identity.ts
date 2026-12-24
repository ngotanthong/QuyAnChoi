export interface VisitorIdentity {
  memberId: number | null;
  memberName: string;
  isGuest: boolean;
}

export type TrackableAction =
  | 'app_open'
  | 'identity_set'
  | 'view_tab'
  | 'view_session'
  | 'view_member'
  | 'view_bill'
  | 'save_bill'
  | 'view_qr'
  | 'report_payment'
  | 'view_recap'
  | 'claim_badge'
  | 'view_summary'
  | 'share_summary';

const DEVICE_ID_KEY = 'qcl_device_id';
const IDENTITY_KEY = 'qcl_visitor_identity';

export function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return `dev_anon_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function getVisitorIdentity(): VisitorIdentity | null {
  try {
    const raw = localStorage.getItem(IDENTITY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.memberName !== 'string') return null;
    return {
      memberId: typeof parsed.memberId === 'number' && parsed.memberId > 0 ? parsed.memberId : null,
      memberName: parsed.memberName,
      isGuest: Boolean(parsed.isGuest),
    };
  } catch {
    return null;
  }
}

export function setVisitorIdentity(identity: VisitorIdentity): void {
  try {
    localStorage.setItem(IDENTITY_KEY, JSON.stringify(identity));
  } catch {
    // ignore storage errors
  }
}

/**
 * Fire-and-forget background event tracker.
 * Never throws, never blocks UI, never triggers the global API loading bar.
 */
export function trackEvent(
  action: TrackableAction,
  targetId?: string | number | null,
  meta?: Record<string, unknown>
): void {
  try {
    const identity = getVisitorIdentity();
    const payload = {
      deviceId: getDeviceId(),
      memberId: identity?.memberId ?? null,
      memberName: identity?.memberName ?? null,
      action,
      targetId: targetId !== undefined && targetId !== null ? String(targetId) : null,
      meta: meta ?? null,
    };
    void fetch('/api/analytics/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // ignore
  }
}
