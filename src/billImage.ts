import type { SessionDetailData } from './types';
import { CATEGORY_META, formatVND, formatWeekdayDate } from './format';

export async function renderBillBlob(data: SessionDetailData): Promise<Blob> {
  const { session, expenses, preview, members } = data;
  const memberBalanceMap = new Map(members.map((m) => [m.id, m.current_balance ?? 0]));

  const width = 440;
  const scale = 2;
  const pad = 22;

  const expRows = expenses.length > 0 ? expenses.length : 1;
  const memberRows = preview.lines.length > 0 ? preview.lines.length : 1;
  const height =
    96 + // header
    48 + expRows * 26 + 34 + // expenses section
    48 + memberRows * 34 + // members section
    46; // footer

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  // Clean white receipt background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Top accent bar
  ctx.fillStyle = '#2563eb';
  ctx.fillRect(0, 0, width, 6);

  let y = 30;
  ctx.textBaseline = 'top';

  // Header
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
      const label = exp.note ? `${cat} (${exp.note})` : cat;

      ctx.textAlign = 'left';
      ctx.fillStyle = '#111827';
      ctx.font = '500 12.5px Inter, -apple-system, sans-serif';
      const clipped = label.length > 28 ? `${label.slice(0, 27)}…` : label;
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

  // Section 2: Members
  ctx.textAlign = 'left';
  ctx.fillStyle = '#6b7280';
  ctx.font = '700 11px Inter, -apple-system, sans-serif';
  ctx.fillText('THÀNH VIÊN', pad, y);
  ctx.textAlign = 'right';
  ctx.fillText('BUỔI NÀY', width - pad - 122, y);
  ctx.fillText('NỘP / CÒN DƯ', width - pad, y);
  y += 22;

  for (const line of preview.lines) {
    const curBal = memberBalanceMap.get(line.memberId) ?? line.netDelta;
    const nameLabel = line.courtHeadCount > 1 ? `${line.name} (${line.courtHeadCount})` : line.name;

    ctx.textAlign = 'left';
    ctx.fillStyle = '#111827';
    ctx.font = '600 13px Inter, -apple-system, sans-serif';
    ctx.fillText(nameLabel.length > 20 ? `${nameLabel.slice(0, 19)}…` : nameLabel, pad, y);

    ctx.textAlign = 'right';
    ctx.fillStyle = line.netDelta > 0 ? '#059669' : line.netDelta < 0 ? '#dc2626' : '#6b7280';
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.fillText(formatVND(line.netDelta, { signed: true }), width - pad - 122, y);

    if (curBal < 0) {
      ctx.fillStyle = '#dc2626';
      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillText(`Nộp ${formatVND(-curBal)}`, width - pad, y);
    } else if (curBal > 0) {
      ctx.fillStyle = '#059669';
      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillText(`Dư +${formatVND(curBal)}`, width - pad, y);
    } else {
      ctx.fillStyle = '#6b7280';
      ctx.font = '600 12.5px "JetBrains Mono", monospace';
      ctx.fillText('Đủ (0₫)', width - pad, y);
    }
    y += 32;
  }

  y += 4;
  drawDashedLine(y);
  y += 14;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#9ca3af';
  ctx.font = '500 11px Inter, -apple-system, sans-serif';
  ctx.fillText('Quỹ Cầu Lông · Minh bạch & Chính xác', width / 2, y);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Không tạo được ảnh Bill'));
    }, 'image/png');
  });
}
