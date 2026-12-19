import { calculateSessionSettlement } from './calc.js';
import { withTransaction, writeAuditLog } from './db.js';

function generateLedgerCode(db) {
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM ledger_entries').get();
  let seq = (row?.max_id || 0) + 1;
  while (true) {
    const code = `GD${String(seq).padStart(3, '0')}`;
    const exists = db.prepare('SELECT 1 FROM ledger_entries WHERE code = ?').get(code);
    if (!exists) return code;
    seq += 1;
  }
}

export function generateSessionCode(db) {
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM sessions').get();
  let seq = (row?.max_id || 0) + 1;
  while (true) {
    const code = `B${String(seq).padStart(2, '0')}`;
    const exists = db.prepare('SELECT 1 FROM sessions WHERE code = ?').get(code);
    if (!exists) return code;
    seq += 1;
  }
}

export function getSettings(db) {
  const rows = db.prepare('SELECT key, value_json FROM app_settings').all();
  const out = {};
  for (const r of rows) {
    try {
      out[r.key] = JSON.parse(r.value_json);
    } catch {
      out[r.key] = {};
    }
  }
  return out;
}

export function getFundSummary(db) {
  const cashRow = db.prepare(`
    SELECT COALESCE(SUM(fund_cash_delta), 0) AS cash_balance
    FROM ledger_entries
  `).get();

  const memberBalances = db.prepare(`
    SELECT
      m.id,
      m.name,
      m.nickname,
      m.phone,
      m.gender,
      m.is_active,
      m.avatar_color,
      COALESCE(SUM(l.member_balance_delta), 0) AS balance,
      COALESCE(SUM(CASE WHEN l.entry_type = 'FUND_CONTRIBUTION' THEN l.amount ELSE 0 END), 0) AS total_contributed,
      COALESCE(SUM(CASE WHEN l.entry_type = 'MEMBER_ADVANCE' THEN l.amount ELSE 0 END), 0) AS total_advanced,
      COALESCE(SUM(CASE WHEN l.entry_type = 'MEMBER_REFUND' THEN l.amount ELSE 0 END), 0) AS total_refunded
    FROM members m
    LEFT JOIN ledger_entries l ON l.member_id = m.id
    GROUP BY m.id
    ORDER BY m.is_active DESC, balance ASC, m.name ASC
  `).all();

  let totalReceivable = 0; // members owe fund (balance < 0)
  let totalPayable = 0;    // fund owes members (balance > 0)
  let debtorsCount = 0;
  let creditorsCount = 0;

  for (const m of memberBalances) {
    if (m.balance < 0) {
      totalReceivable += -m.balance;
      debtorsCount += 1;
    } else if (m.balance > 0) {
      totalPayable += m.balance;
      creditorsCount += 1;
    }
  }

  const netEquityRow = db.prepare(`
    SELECT COALESCE(SUM(fund_cash_delta - member_balance_delta), 0) AS net_equity
    FROM ledger_entries
  `).get();

  const counts = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM members WHERE is_active = 1) AS active_members,
      (SELECT COUNT(*) FROM sessions WHERE is_deleted = 0) AS total_sessions,
      (SELECT COUNT(*) FROM sessions WHERE status = 'SETTLED' AND is_deleted = 0) AS settled_sessions,
      (SELECT COUNT(*) FROM sessions WHERE status = 'DRAFT' AND is_deleted = 0) AS draft_sessions,
      (SELECT COUNT(*) FROM ledger_entries) AS ledger_count
  `).get();

  return {
    fundCashBalance: cashRow.cash_balance,
    totalReceivable,
    totalPayable,
    netFundEquity: netEquityRow.net_equity,
    debtorsCount,
    creditorsCount,
    counts,
    memberBalances,
  };
}

export function getMemberBalance(db, memberId) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(member_balance_delta), 0) AS balance
    FROM ledger_entries
    WHERE member_id = ?
  `).get(memberId);
  return row ? row.balance : 0;
}

export function insertLedgerEntry(db, {
  entryType,
  memberId = null,
  sessionId = null,
  expenseId = null,
  amount,
  fundCashDelta,
  memberBalanceDelta,
  paymentMethod = 'INTERNAL',
  referenceCode = null,
  description,
  reversalOfId = null,
  idempotencyKey = null,
  occurredAt = null,
  createdBy,
}) {
  const intAmount = Math.round(Number(amount));
  if (!Number.isFinite(intAmount) || intAmount < 0) {
    throw new Error('Số tiền giao dịch không hợp lệ.');
  }

  // Idempotency guard: if key already exists, return existing entry (do not duplicate!)
  if (idempotencyKey) {
    const existing = db.prepare('SELECT * FROM ledger_entries WHERE idempotency_key = ?').get(idempotencyKey);
    if (existing) {
      return { entry: existing, duplicate: true };
    }
  }

  const code = generateLedgerCode(db);
  const ts = occurredAt || new Date().toISOString();

  const res = db.prepare(`
    INSERT INTO ledger_entries (
      code, entry_type, member_id, session_id, expense_id,
      amount, fund_cash_delta, member_balance_delta,
      payment_method, reference_code, description,
      reversal_of_id, idempotency_key, occurred_at, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    code,
    entryType,
    memberId,
    sessionId,
    expenseId,
    intAmount,
    Math.round(fundCashDelta),
    Math.round(memberBalanceDelta),
    paymentMethod,
    referenceCode || null,
    description,
    reversalOfId,
    idempotencyKey || null,
    ts,
    createdBy
  );

  const entry = db.prepare('SELECT * FROM ledger_entries WHERE id = ?').get(res.lastInsertRowid);
  return { entry, duplicate: false };
}

export function checkSessionDeletable(db, session) {
  if (!session || session.is_deleted) {
    return { canDelete: false, reason: 'Buổi đánh không tồn tại hoặc đã bị xóa.' };
  }
  if (session.status === 'DRAFT') {
    return { canDelete: true, reason: null };
  }
  // For a settled session, allow deletion only if no member payment/refund occurred at or after settlement time
  const settledAt = session.settled_at || session.updated_at || session.created_at;
  const paymentRow = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM ledger_entries
    WHERE entry_type IN ('FUND_CONTRIBUTION', 'MEMBER_REFUND')
      AND created_at >= datetime(?)
      AND reversal_of_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reversal_of_id = ledger_entries.id)
  `).get(settledAt);
  if (paymentRow && paymentRow.cnt > 0) {
    return {
      canDelete: false,
      reason: `Đã có ${paymentRow.cnt} giao dịch thu/hoàn tiền sau khi chốt buổi này nên không thể xóa. Vui lòng dùng "Điều chỉnh sau chốt".`,
    };
  }
  return { canDelete: true, reason: null };
}

export function deleteSessionAtomic(db, { sessionId, actor, reason = null, ip = null }) {
  return withTransaction(db, () => {
    const session = db.prepare('SELECT * FROM sessions WHERE id = ? AND is_deleted = 0').get(sessionId);
    if (!session) {
      const err = new Error('Không tìm thấy buổi đánh.');
      err.status = 404;
      throw err;
    }

    const check = checkSessionDeletable(db, session);
    if (!check.canDelete) {
      const err = new Error(check.reason);
      err.status = 409;
      throw err;
    }

    if (session.status === 'DRAFT') {
      db.prepare('DELETE FROM session_drink_items WHERE session_id = ?').run(sessionId);
      db.prepare('DELETE FROM session_expenses WHERE session_id = ?').run(sessionId);
      db.prepare('DELETE FROM session_court_attendance WHERE session_id = ?').run(sessionId);
      db.prepare('DELETE FROM session_food_attendance WHERE session_id = ?').run(sessionId);
      db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
      writeAuditLog(db, {
        action: 'SESSION_DRAFT_DELETE',
        entityType: 'session',
        entityId: sessionId,
        actor,
        reason: reason || 'Xóa buổi nháp',
        before: session,
        ip,
      });
      return { mode: 'HARD_DELETED', reversedCount: 0 };
    }

    // SETTLED session with no payments received after settling:
    // Reverse every non-reversed ledger entry linked to this session to preserve immutable ledger integrity!
    const entries = db.prepare(`
      SELECT l.*
      FROM ledger_entries l
      WHERE l.session_id = ?
        AND l.entry_type != 'REVERSAL'
        AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reversal_of_id = l.id)
      ORDER BY l.id ASC
    `).all(sessionId);

    const nowIso = new Date().toISOString();
    const delReason = reason?.trim() || 'Xóa buổi đánh (chưa thu tiền từ ai)';

    for (const orig of entries) {
      insertLedgerEntry(db, {
        entryType: 'REVERSAL',
        memberId: orig.member_id,
        sessionId,
        expenseId: orig.expense_id,
        amount: orig.amount,
        fundCashDelta: -orig.fund_cash_delta,
        memberBalanceDelta: -orig.member_balance_delta,
        paymentMethod: 'INTERNAL',
        description: `Hoàn tác do xóa buổi ${session.title}: ${delReason}`,
        reversalOfId: orig.id,
        idempotencyKey: `session-del-rev:${sessionId}:${orig.id}`,
        occurredAt: nowIso,
        createdBy: actor,
      });
    }

    db.prepare(`
      UPDATE sessions
      SET is_deleted = 1, deleted_at = ?, deleted_by = ?, delete_reason = ?, updated_at = ?
      WHERE id = ?
    `).run(nowIso, actor, delReason, nowIso, sessionId);

    writeAuditLog(db, {
      action: 'SESSION_SETTLED_DELETE',
      entityType: 'session',
      entityId: sessionId,
      actor,
      reason: delReason,
      before: { code: session.code, title: session.title, status: session.status, settlement_version: session.settlement_version },
      after: { is_deleted: 1, reversedCount: entries.length },
      ip,
    });

    return { mode: 'SOFT_DELETED', reversedCount: entries.length };
  });
}

export function loadSessionFullData(db, sessionId) {
  const session = db.prepare('SELECT * FROM sessions WHERE id = ? AND is_deleted = 0').get(sessionId);
  if (!session) return null;
  const deleteCheck = checkSessionDeletable(db, session);

  const members = db.prepare(`
    SELECT m.*, COALESCE(SUM(l.member_balance_delta), 0) AS current_balance
    FROM members m
    LEFT JOIN ledger_entries l ON l.member_id = m.id
    GROUP BY m.id
    ORDER BY m.is_active DESC, m.name ASC
  `).all();
  const courtAttendance = db.prepare(`
    SELECT * FROM session_court_attendance WHERE session_id = ?
  `).all(sessionId);
  const foodAttendance = db.prepare(`
    SELECT * FROM session_food_attendance WHERE session_id = ?
  `).all(sessionId);
  const expenses = db.prepare(`
    SELECT e.*, m.name AS payer_member_name
    FROM session_expenses e
    LEFT JOIN members m ON m.id = e.payer_member_id
    WHERE e.session_id = ?
    ORDER BY e.id ASC
  `).all(sessionId);
  const drinkItems = db.prepare(`
    SELECT d.*, m.name AS member_name
    FROM session_drink_items d
    LEFT JOIN members m ON m.id = d.member_id
    WHERE d.session_id = ?
    ORDER BY d.id ASC
  `).all(sessionId);

  const preview = calculateSessionSettlement({
    session,
    members,
    courtAttendance,
    foodAttendance,
    expenses,
    drinkItems,
  });

  const settlements = db.prepare(`
    SELECT * FROM session_settlements WHERE session_id = ? ORDER BY version DESC
  `).all(sessionId).map((s) => ({
    ...s,
    summary: JSON.parse(s.summary_json || '{}'),
    lines: db.prepare(`
      SELECT l.*, m.name AS member_name, m.gender AS member_gender, m.avatar_color
      FROM session_settlement_lines l
      LEFT JOIN members m ON m.id = l.member_id
      WHERE l.settlement_id = ?
      ORDER BY m.name ASC
    `).all(s.id).map((line) => ({
      ...line,
      breakdown: JSON.parse(line.breakdown_json || '{}'),
    })),
  }));

  const ledgerEntries = db.prepare(`
    SELECT l.*, m.name AS member_name
    FROM ledger_entries l
    LEFT JOIN members m ON m.id = l.member_id
    WHERE l.session_id = ?
    ORDER BY l.id DESC
  `).all(sessionId);

  return {
    session,
    members,
    courtAttendance,
    foodAttendance,
    expenses,
    drinkItems,
    preview,
    settlements,
    ledgerEntries,
    canDelete: deleteCheck.canDelete,
    deleteBlockedReason: deleteCheck.reason,
  };
}

/**
 * Atomically settle a DRAFT session for the first time (version = 1).
 */
export function settleSessionAtomic(db, { sessionId, actor, ip = null, note = null }) {
  return withTransaction(db, () => {
    const data = loadSessionFullData(db, sessionId);
    if (!data) {
      const err = new Error('Không tìm thấy buổi đánh.');
      err.status = 404;
      throw err;
    }
    if (data.session.status === 'SETTLED') {
      const err = new Error('Buổi đánh đã được chốt quyết toán trước đó.');
      err.status = 409;
      throw err;
    }
    if (!data.preview.canSettle || data.preview.errors.length > 0) {
      const err = new Error(data.preview.errors[0] || 'Buổi đánh chưa đủ dữ liệu để chốt quyết toán.');
      err.status = 400;
      err.details = data.preview.errors;
      throw err;
    }

    const version = 1;
    const occurredAt = `${data.session.play_date}T20:00:00.000Z`;
    const nowIso = new Date().toISOString();

    const sRes = db.prepare(`
      INSERT INTO session_settlements (session_id, version, is_adjustment, reason, summary_json, created_by, created_at)
      VALUES (?, ?, 0, ?, ?, ?, ?)
    `).run(
      sessionId,
      version,
      note || 'Chốt quyết toán buổi đánh',
      JSON.stringify({
        counts: data.preview.counts,
        totals: data.preview.totals,
        shuttleMaleX2: data.preview.shuttleMaleX2,
        expenseBreakdowns: data.preview.expenseBreakdowns,
      }),
      actor,
      nowIso
    );
    const settlementId = Number(sRes.lastInsertRowid);

    const insertLine = db.prepare(`
      INSERT INTO session_settlement_lines (
        settlement_id, session_id, member_id,
        court_share, shuttle_share, food_share, drink_share, other_share,
        total_charge, advance_amount, net_delta, breakdown_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const line of data.preview.lines) {
      insertLine.run(
        settlementId,
        sessionId,
        line.memberId,
        line.courtShare,
        line.shuttleShare,
        line.foodShare,
        line.drinkShare,
        line.otherShare,
        line.totalCharge,
        line.advanceAmount,
        line.netDelta,
        JSON.stringify(line)
      );
    }

    // 1. Record payer advances / fund direct expenses (idempotent per expense!)
    for (const exp of data.expenses) {
      const amt = Math.round(Number(exp.amount || 0));
      if (amt <= 0) continue;
      if (exp.payer_type === 'MEMBER' && exp.payer_member_id) {
        insertLedgerEntry(db, {
          entryType: 'MEMBER_ADVANCE',
          memberId: exp.payer_member_id,
          sessionId,
          expenseId: exp.id,
          amount: amt,
          fundCashDelta: 0, // Cash did NOT leave fund! Member paid out of pocket.
          memberBalanceDelta: amt, // Fund now owes member +amt
          paymentMethod: 'INTERNAL',
          description: `${data.session.title} · Ứng tiền: ${exp.title}`,
          idempotencyKey: `session:${sessionId}:exp:${exp.id}:payer`,
          occurredAt,
          createdBy: actor,
        });
      } else {
        insertLedgerEntry(db, {
          entryType: 'FUND_DIRECT_EXPENSE',
          memberId: null,
          sessionId,
          expenseId: exp.id,
          amount: amt,
          fundCashDelta: -amt, // Cash actually left the fund!
          memberBalanceDelta: 0,
          paymentMethod: 'CASH',
          description: `${data.session.title} · Quỹ chi: ${exp.title}`,
          idempotencyKey: `session:${sessionId}:exp:${exp.id}:payer`,
          occurredAt,
          createdBy: actor,
        });
      }
    }

    // 2. Record member session charges
    for (const line of data.preview.lines) {
      if (line.totalCharge <= 0) continue;
      const parts = [];
      if (line.courtShare > 0) parts.push(`Sân ${line.courtShare.toLocaleString('vi-VN')}₫`);
      if (line.shuttleShare > 0) parts.push(`Cầu ${line.shuttleShare.toLocaleString('vi-VN')}₫`);
      if (line.foodShare > 0) parts.push(`Ăn ${line.foodShare.toLocaleString('vi-VN')}₫`);
      if (line.drinkShare > 0) parts.push(`Nước ${line.drinkShare.toLocaleString('vi-VN')}₫`);
      if (line.otherShare > 0) parts.push(`Khác ${line.otherShare.toLocaleString('vi-VN')}₫`);

      insertLedgerEntry(db, {
        entryType: 'SESSION_CHARGE',
        memberId: line.memberId,
        sessionId,
        amount: line.totalCharge,
        fundCashDelta: 0,
        memberBalanceDelta: -line.totalCharge,
        paymentMethod: 'INTERNAL',
        description: `${data.session.title} (${parts.join(', ')})`,
        idempotencyKey: `session:${sessionId}:v1:charge:${line.memberId}`,
        occurredAt,
        createdBy: actor,
      });
    }

    db.prepare(`
      UPDATE sessions
      SET status = 'SETTLED', settlement_version = ?, settled_at = ?, settled_by = ?, updated_at = ?
      WHERE id = ?
    `).run(version, nowIso, actor, nowIso, sessionId);

    writeAuditLog(db, {
      action: 'SESSION_SETTLE',
      entityType: 'session',
      entityId: sessionId,
      actor,
      reason: note || 'Chốt quyết toán buổi đánh',
      before: { status: 'DRAFT', settlement_version: 0 },
      after: {
        status: 'SETTLED',
        settlement_version: version,
        totals: data.preview.totals,
        memberCount: data.preview.lines.length,
      },
      ip,
    });

    return loadSessionFullData(db, sessionId);
  });
}

/**
 * Create a formal ADJUSTMENT for an already-settled session.
 * Never edits/deletes past ledger entries! Computes exact delta from previous settlement version
 * and appends ADJUSTMENT ledger entries + new settlement version + immutable audit log.
 */
export function adjustSettledSessionAtomic(db, {
  sessionId,
  reason,
  updates,
  actor,
  ip = null,
}) {
  if (!reason || reason.trim().length < 3) {
    const err = new Error('Vui lòng nhập lý do điều chỉnh (tối thiểu 3 ký tự).');
    err.status = 400;
    throw err;
  }

  return withTransaction(db, () => {
    const beforeData = loadSessionFullData(db, sessionId);
    if (!beforeData) {
      const err = new Error('Không tìm thấy buổi đánh.');
      err.status = 404;
      throw err;
    }
    if (beforeData.session.status !== 'SETTLED') {
      const err = new Error('Buổi đánh chưa chốt, bạn có thể sửa trực tiếp.');
      err.status = 400;
      throw err;
    }

    const prevSettlement = beforeData.settlements[0]; // highest version
    const prevVersion = beforeData.session.settlement_version;
    const nextVersion = prevVersion + 1;
    const nowIso = new Date().toISOString();

    // Calculate previous net effects per member and for fund cash
    const prevChargeByMember = new Map();
    const prevAdvanceByMember = new Map();
    let prevFundPaid = 0;

    for (const line of prevSettlement.lines) {
      prevChargeByMember.set(line.member_id, line.total_charge);
      prevAdvanceByMember.set(line.member_id, line.advance_amount);
    }
    const prevSummary = prevSettlement.summary || {};
    if (prevSummary.totals && typeof prevSummary.totals.totalPaidByFund === 'number') {
      prevFundPaid = prevSummary.totals.totalPaidByFund;
    }

    // Apply requested changes inside the same atomic transaction
    if (typeof updates.shuttle_male_x2 === 'boolean') {
      db.prepare('UPDATE sessions SET shuttle_male_x2 = ?, updated_at = ? WHERE id = ?')
        .run(updates.shuttle_male_x2 ? 1 : 0, nowIso, sessionId);
    }

    if (Array.isArray(updates.courtAttendance)) {
      db.prepare('DELETE FROM session_court_attendance WHERE session_id = ?').run(sessionId);
      const ins = db.prepare(`
        INSERT INTO session_court_attendance
          (session_id, member_id, present, guest_male_count, guest_female_count, guest_unspecified_count, guest_note, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of updates.courtAttendance) {
        if (!r.present) continue;
        ins.run(
          sessionId,
          r.member_id,
          1,
          Math.max(0, Number(r.guest_male_count || 0)),
          Math.max(0, Number(r.guest_female_count || 0)),
          Math.max(0, Number(r.guest_unspecified_count || 0)),
          r.guest_note || null,
          nowIso
        );
      }
    }

    if (Array.isArray(updates.foodAttendance)) {
      db.prepare('DELETE FROM session_food_attendance WHERE session_id = ?').run(sessionId);
      const ins = db.prepare(`
        INSERT INTO session_food_attendance (session_id, member_id, present, guest_count, guest_note, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const r of updates.foodAttendance) {
        if (!r.present) continue;
        ins.run(sessionId, r.member_id, 1, Math.max(0, Number(r.guest_count || 0)), r.guest_note || null, nowIso);
      }
    }

    if (Array.isArray(updates.expenses)) {
      const existingExpenses = db.prepare('SELECT id FROM session_expenses WHERE session_id = ?').all(sessionId);
      const existingIds = new Set(existingExpenses.map((e) => e.id));
      const keptIds = new Set();

      const updExp = db.prepare(`
        UPDATE session_expenses
        SET category = ?, title = ?, amount = ?, payer_type = ?, payer_member_id = ?,
            allocation_rule = ?, allocation_config_json = ?, note = ?, updated_at = ?
        WHERE id = ? AND session_id = ?
      `);
      const insExp = db.prepare(`
        INSERT INTO session_expenses
          (session_id, category, title, amount, payer_type, payer_member_id, allocation_rule, allocation_config_json, note, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const expIdMap = new Map();
      let firstDrinkExpId = null;

      for (const e of updates.expenses) {
        const amt = Math.round(Number(e.amount || 0));
        const payerMemberId = e.payer_type === 'MEMBER' ? e.payer_member_id : null;
        const cfgJson = JSON.stringify(e.allocation_config || {});

        if (e.id != null && existingIds.has(Number(e.id))) {
          const eid = Number(e.id);
          updExp.run(
            e.category,
            e.title,
            amt,
            e.payer_type,
            payerMemberId,
            e.allocation_rule,
            cfgJson,
            e.note || null,
            nowIso,
            eid,
            sessionId
          );
          keptIds.add(eid);
          expIdMap.set(eid, eid);
          if (e.category === 'DRINK' && firstDrinkExpId == null) firstDrinkExpId = eid;
        } else {
          const res = insExp.run(
            sessionId,
            e.category,
            e.title,
            amt,
            e.payer_type,
            payerMemberId,
            e.allocation_rule,
            cfgJson,
            e.note || null,
            nowIso,
            nowIso
          );
          const newId = Number(res.lastInsertRowid);
          keptIds.add(newId);
          if (e.id != null) expIdMap.set(Number(e.id), newId);
          if (e.category === 'DRINK' && firstDrinkExpId == null) firstDrinkExpId = newId;
        }
      }

      // Handle removed expenses without breaking immutable ledger FK references
      const checkLedgerRef = db.prepare('SELECT COUNT(*) AS cnt FROM ledger_entries WHERE expense_id = ?');
      for (const oldId of existingIds) {
        if (!keptIds.has(oldId)) {
          const refCount = checkLedgerRef.get(oldId).cnt;
          if (refCount > 0) {
            db.prepare(`
              UPDATE session_expenses
              SET amount = 0, note = COALESCE(note || ' ', '') || ?, updated_at = ?
              WHERE id = ?
            `).run(`[Đã hủy ở điều chỉnh v${nextVersion}]`, nowIso, oldId);
          } else {
            db.prepare('DELETE FROM session_drink_items WHERE expense_id = ? AND session_id = ?').run(oldId, sessionId);
            db.prepare('DELETE FROM session_expenses WHERE id = ? AND session_id = ?').run(oldId, sessionId);
          }
        }
      }

      if (Array.isArray(updates.drinkItems)) {
        db.prepare('DELETE FROM session_drink_items WHERE session_id = ?').run(sessionId);
        const insDrink = db.prepare(`
          INSERT INTO session_drink_items
            (session_id, expense_id, member_id, drink_name, quantity, unit_price, amount, note, recorded_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const d of updates.drinkItems) {
          const mappedExpId = d.expense_id ? (expIdMap.get(Number(d.expense_id)) || firstDrinkExpId) : firstDrinkExpId;
          const qty = Math.max(1, Math.round(Number(d.quantity || 1)));
          const unitPrice = Math.max(0, Math.round(Number(d.unit_price || 0)));
          insDrink.run(
            sessionId,
            mappedExpId || null,
            d.member_id,
            d.drink_name,
            qty,
            unitPrice,
            qty * unitPrice,
            d.note || null,
            nowIso
          );
        }
      }
    }

    // Recompute settlement
    const afterData = loadSessionFullData(db, sessionId);
    if (!afterData.preview.canSettle || afterData.preview.errors.length > 0) {
      const err = new Error(afterData.preview.errors[0] || 'Dữ liệu điều chỉnh không hợp lệ.');
      err.status = 400;
      err.details = afterData.preview.errors;
      throw err;
    }

    const sRes = db.prepare(`
      INSERT INTO session_settlements (session_id, version, is_adjustment, reason, summary_json, created_by, created_at)
      VALUES (?, ?, 1, ?, ?, ?, ?)
    `).run(
      sessionId,
      nextVersion,
      reason.trim(),
      JSON.stringify({
        counts: afterData.preview.counts,
        totals: afterData.preview.totals,
        shuttleMaleX2: afterData.preview.shuttleMaleX2,
        expenseBreakdowns: afterData.preview.expenseBreakdowns,
      }),
      actor,
      nowIso
    );
    const settlementId = Number(sRes.lastInsertRowid);

    const insertLine = db.prepare(`
      INSERT INTO session_settlement_lines (
        settlement_id, session_id, member_id,
        court_share, shuttle_share, food_share, drink_share, other_share,
        total_charge, advance_amount, net_delta, breakdown_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const allMemberIds = new Set([
      ...prevChargeByMember.keys(),
      ...prevAdvanceByMember.keys(),
      ...afterData.preview.lines.map((l) => l.memberId),
    ]);
    const newLineMap = new Map(afterData.preview.lines.map((l) => [l.memberId, l]));

    for (const line of afterData.preview.lines) {
      insertLine.run(
        settlementId,
        sessionId,
        line.memberId,
        line.courtShare,
        line.shuttleShare,
        line.foodShare,
        line.drinkShare,
        line.otherShare,
        line.totalCharge,
        line.advanceAmount,
        line.netDelta,
        JSON.stringify(line)
      );
    }

    // Append ADJUSTMENT ledger entries strictly for deltas
    const deltaFundCash = -(afterData.preview.totals.totalPaidByFund - prevFundPaid);
    if (deltaFundCash !== 0) {
      insertLedgerEntry(db, {
        entryType: 'ADJUSTMENT',
        memberId: null,
        sessionId,
        amount: Math.abs(deltaFundCash),
        fundCashDelta: deltaFundCash,
        memberBalanceDelta: 0,
        paymentMethod: 'INTERNAL',
        description: `${afterData.session.title} · ĐC v${nextVersion} (Quỹ chi): ${reason.trim()}`,
        idempotencyKey: `session:${sessionId}:adj:v${nextVersion}:fund`,
        occurredAt: nowIso,
        createdBy: actor,
      });
    }

    for (const memberId of allMemberIds) {
      const prevCharge = prevChargeByMember.get(memberId) || 0;
      const prevAdv = prevAdvanceByMember.get(memberId) || 0;
      const newLine = newLineMap.get(memberId);
      const newCharge = newLine ? newLine.totalCharge : 0;
      const newAdv = newLine ? newLine.advanceAmount : 0;

      const deltaAdv = newAdv - prevAdv;       // + means member advanced more
      const deltaCharge = newCharge - prevCharge; // + means member owes more (balance -)
      const memberDelta = deltaAdv - deltaCharge;

      if (memberDelta !== 0) {
        insertLedgerEntry(db, {
          entryType: 'ADJUSTMENT',
          memberId,
          sessionId,
          amount: Math.abs(memberDelta),
          fundCashDelta: 0,
          memberBalanceDelta: memberDelta,
          paymentMethod: 'INTERNAL',
          description: `${afterData.session.title} · ĐC v${nextVersion}: ${reason.trim()}`,
          idempotencyKey: `session:${sessionId}:adj:v${nextVersion}:m:${memberId}`,
          occurredAt: nowIso,
          createdBy: actor,
        });
      }
    }

    db.prepare(`
      UPDATE sessions SET settlement_version = ?, updated_at = ? WHERE id = ?
    `).run(nextVersion, nowIso, sessionId);

    writeAuditLog(db, {
      action: 'SESSION_ADJUST',
      entityType: 'session',
      entityId: sessionId,
      actor,
      reason: reason.trim(),
      before: { version: prevVersion, totals: prevSummary.totals || {} },
      after: { version: nextVersion, totals: afterData.preview.totals },
      ip,
    });

    return loadSessionFullData(db, sessionId);
  });
}
