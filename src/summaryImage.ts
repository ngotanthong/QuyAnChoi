import { formatVND } from './format';

export interface WrappedSummaryCard {
  key: string;
  scope: 'group' | 'personal';
  period: 'week' | 'month' | '6m' | '12m';
  badge: string;
  label: string;
  startDate: string;
  endDate: string;
  clubName: string;
  totals: {
    sessionsCount: number;
    totalPlayers: number;
    totalExpense: number;
    totalContributed: number;
  };
  topAttendance: Array<{
    id: number;
    name: string;
    avatar_color: string;
    sessionsPlayed: number;
    guestsBrought: number;
  }>;
  topContributor: {
    id: number;
    name: string;
    avatar_color: string;
    totalContributed: number;
  } | null;
  personal: {
    name: string;
    avatar_color?: string;
    sessionsPlayed: number;
    guestsBrought: number;
    periodContributed: number;
    attendanceRank?: number | null;
    topBuddy?: {
      name: string;
      avatar_color: string;
      sharedSessions: number;
    } | null;
  } | null;
}

const PERIOD_PALETTES: Record<
  WrappedSummaryCard['period'],
  { bgTop: string; bgBottom: string; accent: string; badgeBg: string; badgeText: string }
> = {
  week: {
    bgTop: '#1d4ed8',
    bgBottom: '#0f172a',
    accent: '#60a5fa',
    badgeBg: 'rgba(96,165,250,0.2)',
    badgeText: '#bfdbfe',
  },
  month: {
    bgTop: '#047857',
    bgBottom: '#0f172a',
    accent: '#34d399',
    badgeBg: 'rgba(52,211,153,0.2)',
    badgeText: '#a7f3d0',
  },
  '6m': {
    bgTop: '#6d28d9',
    bgBottom: '#0f172a',
    accent: '#c084fc',
    badgeBg: 'rgba(192,132,252,0.22)',
    badgeText: '#e9d5ff',
  },
  '12m': {
    bgTop: '#b45309',
    bgBottom: '#111827',
    accent: '#fbbf24',
    badgeBg: 'rgba(251,191,36,0.22)',
    badgeText: '#fde68a',
  },
};

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  stroke?: string
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

export async function renderSummaryBlob(card: WrappedSummaryCard): Promise<Blob> {
  const width = 440;
  const height = 650;
  const scale = 2;
  const pad = 28;
  const pal = PERIOD_PALETTES[card.period];

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  // Gradient background
  const grad = ctx.createLinearGradient(0, 0, width * 0.4, height);
  grad.addColorStop(0, pal.bgTop);
  grad.addColorStop(1, pal.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle decorative glow orbs
  const orb1 = ctx.createRadialGradient(width - 40, 60, 10, width - 40, 60, 180);
  orb1.addColorStop(0, 'rgba(255,255,255,0.14)');
  orb1.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = orb1;
  ctx.fillRect(0, 0, width, height);

  ctx.textBaseline = 'top';

  // Period badge pill
  let y = 32;
  ctx.font = '700 11px Inter, -apple-system, sans-serif';
  const badgeW = ctx.measureText(card.badge).width + 26;
  drawRoundRect(ctx, (width - badgeW) / 2, y, badgeW, 24, 12, pal.badgeBg);
  ctx.fillStyle = pal.badgeText;
  ctx.textAlign = 'center';
  ctx.fillText(card.badge, width / 2, y + 6);
  y += 38;

  // Main Title
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 26px Inter, -apple-system, sans-serif';
  ctx.fillText(card.label, width / 2, y);
  y += 34;

  // Club subtitle
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = '500 13px Inter, -apple-system, sans-serif';
  ctx.fillText(
    card.scope === 'personal' && card.personal
      ? `${card.personal.name} · CLB ${card.clubName}`
      : `CLB Cầu Lông ${card.clubName}`,
    width / 2,
    y
  );
  y += 32;

  const gap = 12;
  const boxW = (width - pad * 2 - gap) / 2;
  const boxH = 78;

  if (card.scope === 'personal' && card.personal) {
    const p = card.personal;
    const pKpis = [
      {
        label: 'BUỔI BẠN ĐÁNH',
        value: `${p.sessionsPlayed}`,
        sub: p.attendanceRank ? `Hạng #${p.attendanceRank} CLB` : `trên ${card.totals.sessionsCount} buổi`,
      },
      {
        label: 'ĐÃ ĐÓNG QUỸ',
        value: formatVND(p.periodContributed),
        sub: 'trong kỳ này',
      },
      {
        label: 'KHÁCH DẪN THEO',
        value: `${p.guestsBrought}`,
        sub: 'lượt giao lưu',
      },
      {
        label: 'TỔNG BUỔI CLB',
        value: `${card.totals.sessionsCount}`,
        sub: `${card.totals.totalPlayers} lượt ra sân`,
      },
    ];

    pKpis.forEach((k, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const bx = pad + col * (boxW + gap);
      const by = y + row * (boxH + gap);
      drawRoundRect(ctx, bx, by, boxW, boxH, 16, 'rgba(255,255,255,0.1)', 'rgba(255,255,255,0.16)');
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = '700 10px Inter, -apple-system, sans-serif';
      ctx.fillText(k.label, bx + 14, by + 13);
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 19px Inter, -apple-system, sans-serif';
      ctx.fillText(k.value, bx + 14, by + 32);
      ctx.fillStyle = 'rgba(255,255,255,0.58)';
      ctx.font = '500 11px Inter, -apple-system, sans-serif';
      ctx.fillText(k.sub, bx + 14, by + 56);
    });

    y += boxH * 2 + gap + 24;

    if (p.topBuddy) {
      drawRoundRect(ctx, pad, y, width - pad * 2, 74, 16, 'rgba(255,255,255,0.1)', 'rgba(255,255,255,0.18)');
      ctx.textAlign = 'left';
      ctx.fillStyle = pal.badgeText;
      ctx.font = '700 10px Inter, -apple-system, sans-serif';
      ctx.fillText('ĐỐI TÁC / CẠ CỨNG CỦA BẠN', pad + 16, y + 14);
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 16px Inter, -apple-system, sans-serif';
      ctx.fillText(p.topBuddy.name, pad + 16, y + 34);
      ctx.textAlign = 'right';
      ctx.fillStyle = pal.accent;
      ctx.font = '700 13px Inter, -apple-system, sans-serif';
      ctx.fillText(`Đánh chung ${p.topBuddy.sharedSessions} buổi`, width - pad - 16, y + 36);
      y += 90;
    }

    drawRoundRect(ctx, pad, y, width - pad * 2, 54, 14, 'rgba(255,255,255,0.08)');
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.font = '600 12px Inter, -apple-system, sans-serif';
    ctx.fillText(`Cảm ơn ${p.name} đã luôn đồng hành cùng ${card.clubName}!`, width / 2, y + 20);
  } else {
    // 2x2 KPI Grid (Group card)
    const kpis = [
      { label: 'BUỔI ĐÃ ĐÁNH', value: `${card.totals.sessionsCount}`, sub: 'buổi đã chốt' },
      { label: 'LƯỢT RA SÂN', value: `${card.totals.totalPlayers}`, sub: 'thành viên & khách' },
      { label: 'TỔNG CHI PHÍ', value: formatVND(card.totals.totalExpense), sub: 'sân, cầu, ăn uống' },
      { label: 'ĐÃ ĐÓNG QUỸ', value: formatVND(card.totals.totalContributed), sub: 'tổng thu quỹ' },
    ];

    kpis.forEach((k, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const bx = pad + col * (boxW + gap);
      const by = y + row * (boxH + gap);
      drawRoundRect(ctx, bx, by, boxW, boxH, 16, 'rgba(255,255,255,0.1)', 'rgba(255,255,255,0.16)');
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = '700 10px Inter, -apple-system, sans-serif';
      ctx.fillText(k.label, bx + 14, by + 13);

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 19px Inter, -apple-system, sans-serif';
      ctx.fillText(k.value, bx + 14, by + 32);

      ctx.fillStyle = 'rgba(255,255,255,0.58)';
      ctx.font = '500 11px Inter, -apple-system, sans-serif';
      ctx.fillText(k.sub, bx + 14, by + 56);
    });

    y += boxH * 2 + gap + 24;

    // Top 3 Attendance
    const sectionH = 42 + Math.max(1, card.topAttendance.length) * 38;
    drawRoundRect(ctx, pad, y, width - pad * 2, sectionH, 16, 'rgba(255,255,255,0.08)', 'rgba(255,255,255,0.14)');
    ctx.textAlign = 'left';
    ctx.fillStyle = pal.badgeText;
    ctx.font = '700 11px Inter, -apple-system, sans-serif';
    ctx.fillText('TOP CHĂM RA SÂN', pad + 16, y + 14);

    if (card.topAttendance.length === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.font = '500 12px Inter, -apple-system, sans-serif';
      ctx.fillText('Chưa có dữ liệu điểm danh.', pad + 16, y + 40);
    } else {
      card.topAttendance.forEach((m, idx) => {
        const ry = y + 38 + idx * 38;
        const rankColors = ['#f59e0b', '#94a3b8', '#f97316'];
        ctx.beginPath();
        ctx.arc(pad + 26, ry + 13, 11, 0, Math.PI * 2);
        ctx.fillStyle = rankColors[idx] || pal.accent;
        ctx.fill();

        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 11px Inter, -apple-system, sans-serif';
        ctx.fillText(`${idx + 1}`, pad + 26, ry + 7);

        ctx.textAlign = 'left';
        ctx.fillStyle = '#ffffff';
        ctx.font = idx === 0 ? '700 14px Inter, -apple-system, sans-serif' : '600 13px Inter, -apple-system, sans-serif';
        ctx.fillText(m.name, pad + 48, ry + 5);

        ctx.textAlign = 'right';
        ctx.fillStyle = pal.accent;
        ctx.font = '700 13px Inter, -apple-system, sans-serif';
        ctx.fillText(`${m.sessionsPlayed} buổi`, width - pad - 16, ry + 6);
      });
    }

    y += sectionH + 14;

    // Top Contributor highlight
    if (card.topContributor) {
      drawRoundRect(ctx, pad, y, width - pad * 2, 62, 16, 'rgba(251,191,36,0.16)', 'rgba(251,191,36,0.38)');
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fde68a';
      ctx.font = '700 10px Inter, -apple-system, sans-serif';
      ctx.fillText('TOP ĐẠI GIA ĐÓNG QUỸ', pad + 16, y + 12);

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 15px Inter, -apple-system, sans-serif';
      ctx.fillText(card.topContributor.name, pad + 16, y + 30);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#fbbf24';
      ctx.font = '800 15px Inter, -apple-system, sans-serif';
      ctx.fillText(formatVND(card.topContributor.totalContributed), width - pad - 16, y + 30);
    }
  }

  // Balanced footer
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.font = '500 11px Inter, -apple-system, sans-serif';
  ctx.fillText(`Chia sẻ vào nhóm ${card.clubName} ngay · Quỹ Cầu Lông`, width / 2, height - 34);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Không tạo được ảnh tóm tắt.'));
    }, 'image/png');
  });
}
