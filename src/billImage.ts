import type { SessionDetailData } from './types';
import { CATEGORY_META, formatVND, formatWeekdayDate } from './format';

export async function renderBillBlob(data: SessionDetailData): Promise<Blob> {
  const { session, expenses, drinkItems, preview, members, settlements } = data;
  const settled = session.status === 'SETTLED' && settlements.length > 0 ? settlements[0] : null;

  const billLines = settled
    ? settled.lines.map((l) => ({
        memberId: l.member_id,
        name: l.member_name,
        headCount: l.breakdown?.courtHeadCount || 1,
        totalCharge: l.total_charge,
        netDelta: l.net_delta,
      }))
    : preview.lines.map((l) => ({
        memberId: l.memberId,
        name: l.name,
        headCount: l.courtHeadCount || 1,
        totalCharge: l.totalCharge,
        netDelta: l.netDelta,
      }));

  const debtors = members
    .filter((m) => (m.current_balance ?? 0) < 0)
    .sort((a, b) => (a.current_balance ?? 0) - (b.current_balance ?? 0));

  const creditors = members
    .filter((m) => (m.current_balance ?? 0) > 0)
    .sort((a, b) => (b.current_balance ?? 0) - (a.current_balance ?? 0));

  const width = 440;
  const scale = 2;
  const pad = 22;

  const debtorRowH = (idx: number) => (idx < 3 ? 30 : 24);
  const maxHeight =
    200 +
    Math.max(1, expenses.length) * 24 +
    Math.max(1, billLines.length) * 30 +
    debtors.reduce((s, _, i) => s + debtorRowH(i), 24) +
    creditors.reduce((s, _, i) => s + debtorRowH(i), 24) +
    120;

  const tempCanvas = document.createElement('canvas');
  tempCanvas.width = width * scale;
  tempCanvas.height = maxHeight * scale;
  const ctx = tempCanvas.getContext('2d')!;
  ctx.scale(scale, scale);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, maxHeight);

  ctx.fillStyle = '#2563eb';
  ctx.fillRect(0, 0, width, 6);

  // 28px clean breathing room below the 6px top accent bar
  let y = 34;
  ctx.textBaseline = 'top';

  ctx.fillStyle = '#111827';
  ctx.font = '700 17px Inter, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`BILL ${session.title.toUpperCase()}`, width / 2, y);
  y += 26;

  ctx.fillStyle = '#6b7280';
  ctx.font = '500 12px Inter, -apple-system, sans-serif';
  const metaParts = [
    formatWeekdayDate(session.play_date),
    `${preview.counts.totalPlayers} người đánh`,
    preview.counts.totalDiners > 0 ? `${preview.counts.totalDiners} người đi ăn` : '',
    session.shuttle_male_x2 ? 'Nam x2' : '',
  ].filter(Boolean);
  ctx.fillText(metaParts.join(' · '), width / 2, y);
  y += 24;

  const drawDashedLine = (yy: number) => {
    ctx.save();
    ctx.strokeStyle = '#d1d5db';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(pad, yy);
    ctx.lineTo(width - pad, yy);
    ctx.stroke();
    ctx.restore();
  };

  const drawRoundedRect = (rx: number, ry: number, rw: number, rh: number, r: number, fill: string, stroke?: string) => {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  };

  drawDashedLine(y);
  y += 14;

  // Section 1: Expenses
  ctx.textAlign = 'left';
  ctx.fillStyle = '#6b7280';
  ctx.font = '700 11px Inter, -apple-system, sans-serif';
  ctx.fillText('CHI PHÍ HÔM NAY', pad, y);
  y += 20;

  if (expenses.length === 0) {
    ctx.fillStyle = '#9ca3af';
    ctx.font = '400 12px Inter, -apple-system, sans-serif';
    ctx.fillText('Không có khoản chi', pad, y);
    y += 24;
  } else {
    for (const exp of expenses) {
      const cat = CATEGORY_META[exp.category]?.label || exp.category;
      const payer = exp.payer_type === 'MEMBER' ? `${exp.payer_member_name} ứng` : 'Quỹ';
      let label = exp.note ? `${cat} (${exp.note})` : cat;

      if (exp.category === 'DRINK') {
        const linked = drinkItems.filter((d) => d.expense_id === exp.id);
        const items = linked.length > 0 ? linked : drinkItems;
        const names = [...new Set(items.map((d) => d.member_name).filter(Boolean))];
        if (names.length > 0) {
          label = `${cat} (${names.join(', ')})`;
        }
      }

      ctx.textAlign = 'left';
      ctx.fillStyle = '#111827';
      ctx.font = '500 12.5px Inter, -apple-system, sans-serif';
      const clipped = label.length > 30 ? `${label.slice(0, 29)}…` : label;
      ctx.fillText(`${clipped} · ${payer}`, pad, y);

      ctx.textAlign = 'right';
      ctx.font = '600 12.5px "JetBrains Mono", monospace';
      ctx.fillText(formatVND(exp.amount), width - pad, y);
      y += 24;
    }
  }

  y += 4;
  drawDashedLine(y);
  y += 10;

  ctx.textAlign = 'left';
  ctx.fillStyle = '#111827';
  ctx.font = '700 13px Inter, -apple-system, sans-serif';
  ctx.fillText('TỔNG CHI', pad, y);
  ctx.textAlign = 'right';
  ctx.font = '700 14px "JetBrains Mono", monospace';
  ctx.fillText(formatVND(preview.totals.totalExpense), width - pad, y);
  y += 28;

  drawDashedLine(y);
  y += 14;

  // Section 2: Session Settlement Breakdown (neutral text color for Chênh lệch)
  ctx.textAlign = 'left';
  ctx.fillStyle = '#6b7280';
  ctx.font = '700 11px Inter, -apple-system, sans-serif';
  ctx.fillText('CHỐT BUỔI HÔM NAY', pad, y);
  ctx.textAlign = 'right';
  ctx.fillText('PHẢI CHỊU', width - pad - 115, y);
  ctx.fillText('CHÊNH LỆCH', width - pad, y);
  y += 22;

  for (const line of billLines) {
    const nameLabel = line.headCount > 1 ? `${line.name} (${line.headCount})` : line.name;

    ctx.textAlign = 'left';
    ctx.fillStyle = '#111827';
    ctx.font = '600 13px Inter, -apple-system, sans-serif';
    ctx.fillText(nameLabel.length > 20 ? `${nameLabel.slice(0, 19)}…` : nameLabel, pad, y);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#4b5563';
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.fillText(formatVND(line.totalCharge), width - pad - 115, y);

    ctx.fillStyle = line.netDelta === 0 ? '#6b7280' : '#374151';
    ctx.font = '600 12.5px "JetBrains Mono", monospace';
    ctx.fillText(
      line.netDelta === 0 ? '0₫' : formatVND(line.netDelta, { signed: true }),
      width - pad,
      y
    );
    y += 30;
  }

  y += 6;
  drawDashedLine(y);
  y += 14;

  // Section 3: Unpaid Members (Top 3 highlighted)
  ctx.textAlign = 'left';
  ctx.fillStyle = '#dc2626';
  ctx.font = '700 11px Inter, -apple-system, sans-serif';
  ctx.fillText('CHƯA THANH TOÁN', pad, y);
  y += 22;

  if (debtors.length === 0) {
    ctx.fillStyle = '#059669';
    ctx.font = '600 12px Inter, -apple-system, sans-serif';
    ctx.fillText('Tất cả đã thanh toán đủ', pad, y);
    y += 24;
  } else {
    debtors.forEach((d, idx) => {
      const isTop3 = idx < 3;
      const rowH = isTop3 ? 30 : 24;
      if (isTop3) {
        const bg = idx === 0 ? '#fef2f2' : idx === 1 ? '#fff1f2' : '#fff7ed';
        const border = idx === 0 ? '#fecaca' : idx === 1 ? '#fecdd3' : '#fed7aa';
        drawRoundedRect(pad - 6, y - 4, width - (pad - 6) * 2, 26, 7, bg, border);

        const badgeBg = idx === 0 ? '#dc2626' : idx === 1 ? '#e11d48' : '#ea580c';
        drawRoundedRect(pad, y, 18, 18, 9, badgeBg);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.fillText(String(idx + 1), pad + 9, y + 3);

        ctx.textAlign = 'left';
        ctx.fillStyle = '#111827';
        ctx.font = '700 12.5px Inter, -apple-system, sans-serif';
        ctx.fillText(d.name, pad + 25, y + 2);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#dc2626';
        ctx.font = '700 12.5px "JetBrains Mono", monospace';
        ctx.fillText(formatVND(-(d.current_balance ?? 0)), width - pad - 2, y + 2);
      } else {
        ctx.textAlign = 'left';
        ctx.fillStyle = '#374151';
        ctx.font = '500 12px Inter, -apple-system, sans-serif';
        ctx.fillText(`${idx + 1}. ${d.name}`, pad, y);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#dc2626';
        ctx.font = '600 12px "JetBrains Mono", monospace';
        ctx.fillText(formatVND(-(d.current_balance ?? 0)), width - pad, y);
      }
      y += rowH;
    });
  }

  // Section 4: Top Đại Gia (Surplus Members, Top 3 highlighted)
  y += 6;
  drawDashedLine(y);
  y += 14;

  ctx.textAlign = 'left';
  ctx.fillStyle = '#059669';
  ctx.font = '700 11px Inter, -apple-system, sans-serif';
  ctx.fillText('TOP ĐẠI GIA', pad, y);
  y += 22;

  if (creditors.length === 0) {
    ctx.fillStyle = '#6b7280';
    ctx.font = '500 12px Inter, -apple-system, sans-serif';
    ctx.fillText('Chưa có', pad, y);
    y += 24;
  } else {
    creditors.forEach((c, idx) => {
      const isTop3 = idx < 3;
      const rowH = isTop3 ? 30 : 24;
      if (isTop3) {
        const bg = idx === 0 ? '#fffbeb' : idx === 1 ? '#f8fafc' : '#fff7ed';
        const border = idx === 0 ? '#fde68a' : idx === 1 ? '#cbd5e1' : '#fed7aa';
        drawRoundedRect(pad - 6, y - 4, width - (pad - 6) * 2, 26, 7, bg, border);

        const badgeBg = idx === 0 ? '#f59e0b' : idx === 1 ? '#64748b' : '#f97316';
        drawRoundedRect(pad, y, 18, 18, 9, badgeBg);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.fillText(String(idx + 1), pad + 9, y + 3);

        ctx.textAlign = 'left';
        ctx.fillStyle = '#111827';
        ctx.font = '700 12.5px Inter, -apple-system, sans-serif';
        ctx.fillText(c.name, pad + 25, y + 2);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#059669';
        ctx.font = '700 12.5px "JetBrains Mono", monospace';
        ctx.fillText(`+${formatVND(c.current_balance ?? 0)}`, width - pad - 2, y + 2);
      } else {
        ctx.textAlign = 'left';
        ctx.fillStyle = '#374151';
        ctx.font = '500 12px Inter, -apple-system, sans-serif';
        ctx.fillText(`${idx + 1}. ${c.name}`, pad, y);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#059669';
        ctx.font = '600 12px "JetBrains Mono", monospace';
        ctx.fillText(`+${formatVND(c.current_balance ?? 0)}`, width - pad, y);
      }
      y += rowH;
    });
  }

  y += 8;
  drawDashedLine(y);
  y += 16;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#9ca3af';
  ctx.font = '500 11px Inter, -apple-system, sans-serif';
  ctx.fillText('Quỹ Cầu Lông của Đập hụt · ngotanthong', width / 2, y);
  y += 12;

  // Symmetric 28px bottom padding (matches 28px below top accent bar)
  const finalHeight = Math.ceil(y + 28);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = width * scale;
  outCanvas.height = finalHeight * scale;
  const outCtx = outCanvas.getContext('2d')!;
  outCtx.drawImage(
    tempCanvas,
    0,
    0,
    width * scale,
    finalHeight * scale,
    0,
    0,
    width * scale,
    finalHeight * scale
  );

  return new Promise((resolve, reject) => {
    outCanvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Không tạo được ảnh Bill'));
    }, 'image/png');
  });
}
