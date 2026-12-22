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

  const expRows = expenses.length > 0 ? expenses.length : 1;
  const memberRows = billLines.length > 0 ? billLines.length : 1;
  const debtorSectionHeight = debtors.length > 0 ? 44 + debtors.length * 24 + 14 : 44;
  const creditorSectionHeight = creditors.length > 0 ? 44 + creditors.length * 24 + 14 : 44;

  const height =
    96 + // header
    48 + expRows * 24 + 36 + // expenses section
    48 + memberRows * 30 + 16 + // members section
    debtorSectionHeight + // debtors section
    creditorSectionHeight + // productive members (surplus) section
    44; // footer

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#2563eb';
  ctx.fillRect(0, 0, width, 6);

  let y = 28;
  ctx.textBaseline = 'top';

  ctx.fillStyle = '#111827';
  ctx.font = '700 17px Inter, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`BILL ${session.title.toUpperCase()}`, width / 2, y);
  y += 24;

  ctx.fillStyle = '#6b7280';
  ctx.font = '500 12px Inter, -apple-system, sans-serif';
  const metaParts = [
    formatWeekdayDate(session.play_date),
    `${preview.counts.totalPlayers} đánh`,
    preview.counts.totalDiners > 0 ? `${preview.counts.totalDiners} ăn` : '',
    session.shuttle_male_x2 ? 'Nam x2' : '',
  ].filter(Boolean);
  ctx.fillText(metaParts.join(' · '), width / 2, y);
  y += 26;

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

  // Section 2: Session Settlement Breakdown (100% aligned with settled table)
  ctx.textAlign = 'left';
  ctx.fillStyle = '#6b7280';
  ctx.font = '700 11px Inter, -apple-system, sans-serif';
  ctx.fillText('CHỐT BUỔI HÔM NAY', pad, y);
  ctx.textAlign = 'right';
  ctx.fillText('PHẢI CHỊU', width - pad - 122, y);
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
    ctx.fillText(formatVND(line.totalCharge), width - pad - 122, y);

    if (line.netDelta < 0) {
      ctx.fillStyle = '#dc2626';
      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillText(`-${formatVND(-line.netDelta)}`, width - pad, y);
    } else if (line.netDelta > 0) {
      ctx.fillStyle = '#059669';
      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillText(`+${formatVND(line.netDelta)}`, width - pad, y);
    } else {
      ctx.fillStyle = '#6b7280';
      ctx.font = '600 12.5px "JetBrains Mono", monospace';
      ctx.fillText('0₫', width - pad, y);
    }
    y += 30;
  }

  // Section 4: Productive Members (Positive Balance / Surplus)
  y += 6;
  drawDashedLine(y);
  y += 14;

  ctx.textAlign = 'left';
  ctx.fillStyle = '#059669';
  ctx.font = '700 11px Inter, -apple-system, sans-serif';
  ctx.fillText('THÀNH VIÊN NĂNG SUẤT', pad, y);
  y += 22;

  if (creditors.length === 0) {
    ctx.fillStyle = '#6b7280';
    ctx.font = '500 12px Inter, -apple-system, sans-serif';
    ctx.fillText('Chưa có', pad, y);
    y += 24;
  } else {
    for (const c of creditors) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#111827';
      ctx.font = '600 12.5px Inter, -apple-system, sans-serif';
      ctx.fillText(c.name, pad, y);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#059669';
      ctx.font = '700 12.5px "JetBrains Mono", monospace';
      ctx.fillText(`+${formatVND(c.current_balance ?? 0)}`, width - pad, y);
      y += 24;
    }
  }

  y += 6;
  drawDashedLine(y);
  y += 14;

  // Section 3: Unpaid Members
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
    for (const d of debtors) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#111827';
      ctx.font = '600 12.5px Inter, -apple-system, sans-serif';
      ctx.fillText(d.name, pad, y);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#dc2626';
      ctx.font = '700 12.5px "JetBrains Mono", monospace';
      ctx.fillText(formatVND(-(d.current_balance ?? 0)), width - pad, y);
      y += 24;
    }
  }

  // Section 4: Productive Members (Positive Balance / Surplus)
  y += 6;
  drawDashedLine(y);
  y += 14;

  ctx.textAlign = 'left';
  ctx.fillStyle = '#059669';
  ctx.font = '700 11px Inter, -apple-system, sans-serif';
  ctx.fillText('THÀNH VIÊN NĂNG SUẤT', pad, y);
  y += 22;

  if (creditors.length === 0) {
    ctx.fillStyle = '#6b7280';
    ctx.font = '500 12px Inter, -apple-system, sans-serif';
    ctx.fillText('Chưa có', pad, y);
    y += 24;
  } else {
    for (const c of creditors) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#111827';
      ctx.font = '600 12.5px Inter, -apple-system, sans-serif';
      ctx.fillText(c.name, pad, y);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#059669';
      ctx.font = '700 12.5px "JetBrains Mono", monospace';
      ctx.fillText(`+${formatVND(c.current_balance ?? 0)}`, width - pad, y);
      y += 24;
    }
  }

  y += 6;
  drawDashedLine(y);
  y += 14;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#9ca3af';
  ctx.font = '500 11px Inter, -apple-system, sans-serif';
  ctx.fillText('Quỹ Cầu Lông của Đập hụt · ngotanthong ', width / 2, y);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Không tạo được ảnh Bill'));
    }, 'image/png');
  });
}
