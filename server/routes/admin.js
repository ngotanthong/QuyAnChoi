import express from 'express';
import fs from 'node:fs';
import { z } from 'zod';
import { getClientIp, requireAdmin } from '../auth.js';
import { createBackupFile, getBackupDir, runIntegrityCheck, withTransaction, writeAuditLog } from '../db.js';
import {
  adjustSettledSessionAtomic,
  deleteSessionAtomic,
  generateSessionCode,
  getFundSummary,
  getMemberBalance,
  getSettings,
  insertLedgerEntry,
  loadSessionFullData,
  settleSessionAtomic,
} from '../ledger.js';

const AVATAR_COLORS = [
  '#2563eb', '#0d9488', '#059669', '#d97706',
  '#dc2626', '#7c3aed', '#db2777', '#0284c7',
  '#4f46e5', '#65a30d',
];

const memberSchema = z.object({
  name: z.string().trim().min(1, 'Nhập tên thành viên').max(80),
  nickname: z.string().trim().max(40).optional().nullable(),
  phone: z.string().trim().max(24).optional().nullable(),
  gender: z.enum(['MALE', 'FEMALE']),
  note: z.string().trim().max(300).optional().nullable(),
  is_active: z.boolean().optional(),
  avatar_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});

const sessionCreateSchema = z.object({
  title: z.string().trim().min(1, 'Nhập tên buổi đánh').max(120),
  play_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày đánh không đúng định dạng YYYY-MM-DD'),
  start_time: z.string().max(10).optional().nullable(),
  end_time: z.string().max(10).optional().nullable(),
  location: z.string().trim().max(120).optional().nullable(),
  court_count: z.number().int().min(1).max(20).optional(),
  shuttle_male_x2: z.boolean().optional(),
  notes: z.string().trim().max(500).optional().nullable(),
});

const expenseSchema = z.object({
  category: z.enum(['COURT', 'SHUTTLE', 'FOOD', 'DRINK', 'OTHER']),
  title: z.string().trim().min(1, 'Nhập tên khoản chi').max(120),
  amount: z.number().int().min(0, 'Số tiền phải >= 0').max(100_000_000),
  payer_type: z.enum(['FUND', 'MEMBER']),
  payer_member_id: z.number().int().positive().nullable().optional(),
  allocation_rule: z.enum([
    'EQUAL_PLAYERS',
    'SHUTTLE_RULE',
    'EQUAL_FOOD',
    'DRINK_BY_ITEM',
    'EQUAL_ALL_ATTENDED',
    'EQUAL_CUSTOM',
    'SPECIFIC_MEMBER',
    'FUND_ABSORBED',
  ]).optional(),
  allocation_config: z.record(z.string(), z.any()).optional(),
  note: z.string().trim().max(300).optional().nullable(),
});

const drinkItemSchema = z.object({
  expense_id: z.number().int().positive().nullable().optional(),
  member_id: z.number().int().positive(),
  drink_name: z.string().trim().min(1, 'Nhập tên nước uống').max(80),
  quantity: z.number().int().min(1, 'Số chai tối thiểu là 1').max(100),
  unit_price: z.number().int().min(0, 'Đơn giá phải >= 0').max(1_000_000),
  note: z.string().trim().max(200).optional().nullable(),
});

const ledgerCreateSchema = z.object({
  entry_type: z.enum([
    'FUND_CONTRIBUTION',
    'MEMBER_REFUND',
    'MEMBER_ADVANCE',
    'FUND_DIRECT_EXPENSE',
    'FUND_INCOME_OTHER',
    'FUND_EXPENSE_OTHER',
    'ADJUSTMENT',
  ]),
  member_id: z.number().int().positive().nullable().optional(),
  amount: z.number().int().min(1, 'Số tiền phải lớn hơn 0').max(500_000_000),
  fund_cash_delta: z.number().int().optional(),
  member_balance_delta: z.number().int().optional(),
  payment_method: z.enum(['CASH', 'TRANSFER', 'INTERNAL']).default('TRANSFER'),
  reference_code: z.string().trim().max(80).optional().nullable(),
  description: z.string().trim().min(2, 'Vui lòng nhập diễn giải').max(300),
  occurred_at: z.string().optional(),
  idempotency_key: z.string().trim().min(8).max(120).optional(),
  confirm_duplicate: z.boolean().optional(),
});

function csvEscape(val) {
  const s = val == null ? '' : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function defaultRuleForCategory(category) {
  switch (category) {
    case 'COURT': return 'EQUAL_PLAYERS';
    case 'SHUTTLE': return 'SHUTTLE_RULE';
    case 'FOOD': return 'EQUAL_FOOD';
    case 'DRINK': return 'DRINK_BY_ITEM';
    default: return 'EQUAL_ALL_ATTENDED';
  }
}

async function ensureDraftSession(db, sessionId) {
  const s = await db.get('SELECT * FROM sessions WHERE id = ? AND is_deleted = 0', sessionId);
  if (!s) {
    const err = new Error('Không tìm thấy buổi đánh.');
    err.status = 404;
    throw err;
  }
  if (s.status === 'SETTLED') {
    const err = new Error('Buổi đánh đã chốt quyết toán, không thể sửa trực tiếp. Vui lòng dùng chức năng Tạo điều chỉnh.');
    err.status = 409;
    throw err;
  }
  return s;
}

async function syncDrinkExpenseAmount(db, expenseId) {
  if (!expenseId) return;
  const exp = await db.get('SELECT id, category FROM session_expenses WHERE id = ?', expenseId);
  if (!exp || exp.category !== 'DRINK') return;
  const row = await db.get('SELECT COALESCE(SUM(amount), 0) AS total FROM session_drink_items WHERE expense_id = ?', expenseId);
  await db.run(`UPDATE session_expenses SET amount = ?, updated_at = datetime('now') WHERE id = ?`, Number(row?.total || 0), expenseId);
}

export function createAdminRouter(db) {
  const router = express.Router();
  router.use(requireAdmin(db));

  // ==================== MEMBERS ====================
  router.get('/members', async (_req, res) => {
    const summary = await getFundSummary(db);
    res.json({ members: summary.memberBalances });
  });

  router.post('/members', async (req, res) => {
    const parsed = memberSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu thành viên không hợp lệ.' });
    }
    const { name, nickname, phone, gender, note, avatar_color } = parsed.data;
    const dup = await db.get('SELECT id, name FROM members WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))', name);
    if (dup && !req.body.confirmDuplicate) {
      return res.status(409).json({
        error: `Đã có thành viên tên "${dup.name}". Bạn có chắc muốn tạo trùng tên không?`,
        duplicate: true,
      });
    }
    const color = avatar_color || AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    const r = await db.run(
      `INSERT INTO members (name, nickname, phone, gender, is_active, note, avatar_color)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      name,
      nickname || null,
      phone || null,
      gender,
      note || null,
      color
    );
    const member = await db.get('SELECT * FROM members WHERE id = ?', r.lastInsertRowid);

    await writeAuditLog(db, {
      action: 'MEMBER_CREATE',
      entityType: 'member',
      entityId: member.id,
      actor: req.admin.username,
      after: member,
      ip: getClientIp(req),
    });

    res.status(201).json({ member });
  });

  router.put('/members/:id', async (req, res) => {
    const id = Number(req.params.id);
    const before = await db.get('SELECT * FROM members WHERE id = ?', id);
    if (!before) return res.status(404).json({ error: 'Không tìm thấy thành viên.' });

    const parsed = memberSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' });
    }
    const d = parsed.data;
    await db.run(
      `UPDATE members
       SET name = ?, nickname = ?, phone = ?, gender = ?, note = ?, is_active = ?, avatar_color = ?, updated_at = datetime('now')
       WHERE id = ?`,
      d.name ?? before.name,
      d.nickname !== undefined ? (d.nickname || null) : before.nickname,
      d.phone !== undefined ? (d.phone || null) : before.phone,
      d.gender ?? before.gender,
      d.note !== undefined ? (d.note || null) : before.note,
      d.is_active !== undefined ? (d.is_active ? 1 : 0) : before.is_active,
      d.avatar_color ?? before.avatar_color,
      id
    );
    const after = await db.get('SELECT * FROM members WHERE id = ?', id);

    await writeAuditLog(db, {
      action: 'MEMBER_UPDATE',
      entityType: 'member',
      entityId: id,
      actor: req.admin.username,
      before,
      after,
      ip: getClientIp(req),
    });

    res.json({ member: after });
  });

  // ==================== SESSIONS ====================
  router.post('/sessions', async (req, res) => {
    const parsed = sessionCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Thông tin buổi đánh không hợp lệ.' });
    }
    const d = parsed.data;
    const dup = await db.get(
      `SELECT id, code, title FROM sessions
       WHERE is_deleted = 0 AND play_date = ? AND LOWER(TRIM(COALESCE(location, ''))) = LOWER(TRIM(?))`,
      d.play_date,
      d.location || ''
    );
    if (dup && !req.body.confirmDuplicate) {
      return res.status(409).json({
        error: `Đã có buổi đánh "${dup.title}" (${dup.code}) cùng ngày và địa điểm. Vẫn muốn tạo thêm?`,
        duplicate: true,
      });
    }

    const code = await generateSessionCode(db);
    const r = await db.run(
      `INSERT INTO sessions (code, title, play_date, start_time, end_time, location, court_count, shuttle_male_x2, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      code,
      d.title,
      d.play_date,
      d.start_time || null,
      d.end_time || null,
      d.location || null,
      d.court_count || 1,
      d.shuttle_male_x2 ? 1 : 0,
      d.notes || null
    );
    const session = await db.get('SELECT * FROM sessions WHERE id = ?', r.lastInsertRowid);

    await writeAuditLog(db, {
      action: 'SESSION_CREATE',
      entityType: 'session',
      entityId: session.id,
      actor: req.admin.username,
      after: session,
      ip: getClientIp(req),
    });

    res.status(201).json({ session });
  });

  router.put('/sessions/:id', async (req, res) => {
    const id = Number(req.params.id);
    const before = await ensureDraftSession(db, id);
    const parsed = sessionCreateSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' });
    }
    const d = parsed.data;
    await db.run(
      `UPDATE sessions
       SET title = ?, play_date = ?, start_time = ?, end_time = ?, location = ?,
           court_count = ?, shuttle_male_x2 = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ?`,
      d.title ?? before.title,
      d.play_date ?? before.play_date,
      d.start_time !== undefined ? (d.start_time || null) : before.start_time,
      d.end_time !== undefined ? (d.end_time || null) : before.end_time,
      d.location !== undefined ? (d.location || null) : before.location,
      d.court_count ?? before.court_count,
      d.shuttle_male_x2 !== undefined ? (d.shuttle_male_x2 ? 1 : 0) : before.shuttle_male_x2,
      d.notes !== undefined ? (d.notes || null) : before.notes,
      id
    );
    const full = await loadSessionFullData(db, id);
    await writeAuditLog(db, {
      action: 'SESSION_UPDATE',
      entityType: 'session',
      entityId: id,
      actor: req.admin.username,
      before: { title: before.title, play_date: before.play_date, shuttle_male_x2: before.shuttle_male_x2 },
      after: { title: full.session.title, play_date: full.session.play_date, shuttle_male_x2: full.session.shuttle_male_x2 },
      ip: getClientIp(req),
    });
    res.json(full);
  });

  router.delete('/sessions/:id', async (req, res) => {
    const id = Number(req.params.id);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : null;
    try {
      const result = await deleteSessionAtomic(db, {
        sessionId: id,
        actor: req.admin.username,
        reason,
        ip: getClientIp(req),
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.put('/sessions/:id/attendance/court', async (req, res) => {
    const id = Number(req.params.id);
    await ensureDraftSession(db, id);
    const schema = z.object({
      member_id: z.number().int().positive(),
      present: z.boolean(),
      guest_male_count: z.number().int().min(0).max(20).default(0),
      guest_female_count: z.number().int().min(0).max(20).default(0),
      guest_unspecified_count: z.number().int().min(0).max(20).default(0),
      guest_note: z.string().trim().max(200).optional().nullable(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu điểm danh không hợp lệ.' });
    }
    const d = parsed.data;
    if (!d.present) {
      await db.run('DELETE FROM session_court_attendance WHERE session_id = ? AND member_id = ?', id, d.member_id);
    } else {
      await db.run(
        `INSERT INTO session_court_attendance
           (session_id, member_id, present, guest_male_count, guest_female_count, guest_unspecified_count, guest_note, updated_at)
         VALUES (?, ?, 1, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(session_id, member_id) DO UPDATE SET
           present = 1,
           guest_male_count = excluded.guest_male_count,
           guest_female_count = excluded.guest_female_count,
           guest_unspecified_count = excluded.guest_unspecified_count,
           guest_note = excluded.guest_note,
           updated_at = datetime('now')`,
        id,
        d.member_id,
        d.guest_male_count,
        d.guest_female_count,
        d.guest_unspecified_count,
        d.guest_note || null
      );
    }
    if (req.query.fast === '1') {
      return res.json({ ok: true });
    }
    res.json(await loadSessionFullData(db, id));
  });

  router.put('/sessions/:id/attendance/food', async (req, res) => {
    const id = Number(req.params.id);
    await ensureDraftSession(db, id);
    const schema = z.object({
      member_id: z.number().int().positive(),
      present: z.boolean(),
      guest_count: z.number().int().min(0).max(20).default(0),
      guest_note: z.string().trim().max(200).optional().nullable(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu điểm danh ăn không hợp lệ.' });
    }
    const d = parsed.data;
    if (!d.present) {
      await db.run('DELETE FROM session_food_attendance WHERE session_id = ? AND member_id = ?', id, d.member_id);
    } else {
      await db.run(
        `INSERT INTO session_food_attendance (session_id, member_id, present, guest_count, guest_note, updated_at)
         VALUES (?, ?, 1, ?, ?, datetime('now'))
         ON CONFLICT(session_id, member_id) DO UPDATE SET
           present = 1,
           guest_count = excluded.guest_count,
           guest_note = excluded.guest_note,
           updated_at = datetime('now')`,
        id,
        d.member_id,
        d.guest_count,
        d.guest_note || null
      );
    }
    if (req.query.fast === '1') {
      return res.json({ ok: true });
    }
    res.json(await loadSessionFullData(db, id));
  });

  router.post('/sessions/:id/attendance/copy-court-to-food', async (req, res) => {
    const id = Number(req.params.id);
    await ensureDraftSession(db, id);
    await withTransaction(db, async (tx) => {
      const court = await tx.all('SELECT * FROM session_court_attendance WHERE session_id = ? AND present = 1', id);
      for (const r of court) {
        const g = Number(r.guest_male_count || 0) + Number(r.guest_female_count || 0) + Number(r.guest_unspecified_count || 0);
        await tx.run(
          `INSERT INTO session_food_attendance (session_id, member_id, present, guest_count, guest_note, updated_at)
           VALUES (?, ?, 1, ?, ?, datetime('now'))
           ON CONFLICT(session_id, member_id) DO NOTHING`,
          id,
          r.member_id,
          g,
          r.guest_note || null
        );
      }
    });
    res.json(await loadSessionFullData(db, id));
  });

  router.post('/sessions/:id/expenses', async (req, res) => {
    const id = Number(req.params.id);
    await ensureDraftSession(db, id);
    const parsed = expenseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu khoản chi không hợp lệ.' });
    }
    const d = parsed.data;
    if (d.payer_type === 'MEMBER' && !d.payer_member_id) {
      return res.status(400).json({ error: 'Vui lòng chọn thành viên ứng tiền.' });
    }
    const rule = d.category === 'OTHER'
      ? (d.allocation_rule || 'EQUAL_ALL_ATTENDED')
      : defaultRuleForCategory(d.category);

    await db.run(
      `INSERT INTO session_expenses
         (session_id, category, title, amount, payer_type, payer_member_id, allocation_rule, allocation_config_json, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      d.category,
      d.title,
      d.amount,
      d.payer_type,
      d.payer_type === 'MEMBER' ? d.payer_member_id : null,
      rule,
      JSON.stringify(d.allocation_config || {}),
      d.note || null
    );
    res.status(201).json(await loadSessionFullData(db, id));
  });

  router.put('/sessions/:id/expenses/:expId', async (req, res) => {
    const id = Number(req.params.id);
    const expId = Number(req.params.expId);
    await ensureDraftSession(db, id);
    const before = await db.get('SELECT * FROM session_expenses WHERE id = ? AND session_id = ?', expId, id);
    if (!before) return res.status(404).json({ error: 'Không tìm thấy khoản chi.' });

    const parsed = expenseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu khoản chi không hợp lệ.' });
    }
    const d = parsed.data;
    if (d.payer_type === 'MEMBER' && !d.payer_member_id) {
      return res.status(400).json({ error: 'Vui lòng chọn thành viên ứng tiền.' });
    }
    const rule = d.category === 'OTHER'
      ? (d.allocation_rule || before.allocation_rule)
      : defaultRuleForCategory(d.category);

    await db.run(
      `UPDATE session_expenses
       SET category = ?, title = ?, amount = ?, payer_type = ?, payer_member_id = ?,
           allocation_rule = ?, allocation_config_json = ?, note = ?, updated_at = datetime('now')
       WHERE id = ? AND session_id = ?`,
      d.category,
      d.title,
      d.amount,
      d.payer_type,
      d.payer_type === 'MEMBER' ? d.payer_member_id : null,
      rule,
      JSON.stringify(d.allocation_config || {}),
      d.note || null,
      expId,
      id
    );
    res.json(await loadSessionFullData(db, id));
  });

  router.delete('/sessions/:id/expenses/:expId', async (req, res) => {
    const id = Number(req.params.id);
    const expId = Number(req.params.expId);
    await ensureDraftSession(db, id);
    await withTransaction(db, async (tx) => {
      await tx.run('DELETE FROM session_drink_items WHERE expense_id = ? AND session_id = ?', expId, id);
      await tx.run('DELETE FROM session_expenses WHERE id = ? AND session_id = ?', expId, id);
    });
    res.json(await loadSessionFullData(db, id));
  });

  router.post('/sessions/:id/drinks', async (req, res) => {
    const id = Number(req.params.id);
    await ensureDraftSession(db, id);
    const parsed = drinkItemSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu nước uống không hợp lệ.' });
    }
    const d = parsed.data;
    const autoCreateExpense = req.body.autoSyncExpense !== false;

    await withTransaction(db, async (tx) => {
      let expenseId = d.expense_id || null;
      if (!expenseId) {
        const existingDrinkExp = await tx.get(
          `SELECT id FROM session_expenses WHERE session_id = ? AND category = 'DRINK' ORDER BY id ASC LIMIT 1`,
          id
        );
        if (existingDrinkExp) {
          expenseId = Number(existingDrinkExp.id);
        } else {
          const payerType = req.body.payer_type === 'MEMBER' && req.body.payer_member_id ? 'MEMBER' : 'FUND';
          const payerId = payerType === 'MEMBER' ? Number(req.body.payer_member_id) : null;
          const r = await tx.run(
            `INSERT INTO session_expenses (session_id, category, title, amount, payer_type, payer_member_id, allocation_rule, allocation_config_json)
             VALUES (?, 'DRINK', 'Nước uống', 0, ?, ?, 'DRINK_BY_ITEM', '{}')`,
            id,
            payerType,
            payerId
          );
          expenseId = r.lastInsertRowid;
        }
      }

      const lineTotal = d.quantity * d.unit_price;
      await tx.run(
        `INSERT INTO session_drink_items (session_id, expense_id, member_id, drink_name, quantity, unit_price, amount, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        expenseId,
        d.member_id,
        d.drink_name,
        d.quantity,
        d.unit_price,
        lineTotal,
        d.note || null
      );

      if (autoCreateExpense) await syncDrinkExpenseAmount(tx, expenseId);
    });

    res.status(201).json(await loadSessionFullData(db, id));
  });

  router.delete('/sessions/:id/drinks/:drinkId', async (req, res) => {
    const id = Number(req.params.id);
    const drinkId = Number(req.params.drinkId);
    await ensureDraftSession(db, id);
    await withTransaction(db, async (tx) => {
      const item = await tx.get('SELECT * FROM session_drink_items WHERE id = ? AND session_id = ?', drinkId, id);
      if (item) {
        await tx.run('DELETE FROM session_drink_items WHERE id = ?', drinkId);
        if (req.query.syncExpense !== 'false' && item.expense_id) {
          await syncDrinkExpenseAmount(tx, item.expense_id);
        }
      }
    });
    res.json(await loadSessionFullData(db, id));
  });

  router.post('/sessions/:id/settle', async (req, res) => {
    const id = Number(req.params.id);
    try {
      const data = await settleSessionAtomic(db, {
        sessionId: id,
        actor: req.admin.username,
        ip: getClientIp(req),
        note: typeof req.body?.note === 'string' ? req.body.note.trim() : null,
      });
      res.json(data);
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message, details: err.details });
    }
  });

  router.post('/sessions/:id/adjust', async (req, res) => {
    const id = Number(req.params.id);
    const schema = z.object({
      reason: z.string().trim().min(3, 'Vui lòng nhập lý do điều chỉnh (tối thiểu 3 ký tự).').max(400),
      shuttle_male_x2: z.boolean().optional(),
      courtAttendance: z.array(z.any()).optional(),
      foodAttendance: z.array(z.any()).optional(),
      expenses: z.array(z.any()).optional(),
      drinkItems: z.array(z.any()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu điều chỉnh không hợp lệ.' });
    }
    try {
      const data = await adjustSettledSessionAtomic(db, {
        sessionId: id,
        reason: parsed.data.reason,
        updates: parsed.data,
        actor: req.admin.username,
        ip: getClientIp(req),
      });
      res.json(data);
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message, details: err.details });
    }
  });

  // ==================== LEDGER TRANSACTIONS ====================
  router.post('/ledger', async (req, res) => {
    const parsed = ledgerCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu giao dịch không hợp lệ.' });
    }
    const d = parsed.data;

    const needsMember = ['FUND_CONTRIBUTION', 'MEMBER_REFUND', 'MEMBER_ADVANCE'].includes(d.entry_type);
    if (needsMember && !d.member_id) {
      return res.status(400).json({ error: 'Loại giao dịch này bắt buộc chọn thành viên.' });
    }
    if (d.member_id) {
      const m = await db.get('SELECT id, name FROM members WHERE id = ?', d.member_id);
      if (!m) return res.status(404).json({ error: 'Không tìm thấy thành viên.' });
    }

    let fundCashDelta = 0;
    let memberBalanceDelta = 0;

    switch (d.entry_type) {
      case 'FUND_CONTRIBUTION':
        fundCashDelta = d.amount;
        memberBalanceDelta = d.amount;
        break;
      case 'MEMBER_REFUND':
        fundCashDelta = -d.amount;
        memberBalanceDelta = -d.amount;
        break;
      case 'MEMBER_ADVANCE':
        fundCashDelta = 0;
        memberBalanceDelta = d.amount;
        break;
      case 'FUND_DIRECT_EXPENSE':
      case 'FUND_EXPENSE_OTHER':
        fundCashDelta = -d.amount;
        memberBalanceDelta = 0;
        break;
      case 'FUND_INCOME_OTHER':
        fundCashDelta = d.amount;
        memberBalanceDelta = 0;
        break;
      case 'ADJUSTMENT':
        fundCashDelta = Number.isInteger(d.fund_cash_delta) ? d.fund_cash_delta : 0;
        memberBalanceDelta = Number.isInteger(d.member_balance_delta) ? d.member_balance_delta : 0;
        if (fundCashDelta === 0 && memberBalanceDelta === 0) {
          return res.status(400).json({ error: 'Bút toán điều chỉnh phải thay đổi tiền quỹ hoặc số dư thành viên.' });
        }
        if (memberBalanceDelta !== 0 && !d.member_id) {
          return res.status(400).json({ error: 'Điều chỉnh số dư thành viên cần chọn thành viên.' });
        }
        break;
    }

    if (!d.confirm_duplicate && !d.idempotency_key) {
      const recentDup = await db.get(
        `SELECT id, code, description, created_at FROM ledger_entries
         WHERE entry_type = ? AND COALESCE(member_id, -1) = COALESCE(?, -1)
           AND amount = ?
           AND created_at >= datetime('now', '-2 minutes')
         LIMIT 1`,
        d.entry_type,
        d.member_id || null,
        d.amount
      );
      if (recentDup) {
        return res.status(409).json({
          error: `Phát hiện giao dịch tương tự vừa tạo (${recentDup.code}: ${recentDup.description}). Kiểm tra lại để tránh ghi trùng.`,
          duplicate: true,
        });
      }
    }

    try {
      const result = await withTransaction(db, async (tx) => {
        const warnings = [];
        if (d.entry_type === 'MEMBER_REFUND' && d.member_id) {
          const bal = await getMemberBalance(tx, d.member_id);
          if (bal <= 0) {
            warnings.push('Thành viên hiện không có số dư dương (quỹ không nợ thành viên này).');
          } else if (d.amount > bal) {
            warnings.push(`Số tiền hoàn (${d.amount.toLocaleString('vi-VN')}₫) lớn hơn số dư dương hiện tại (${bal.toLocaleString('vi-VN')}₫).`);
          }
        }

        const { entry, duplicate } = await insertLedgerEntry(tx, {
          entryType: d.entry_type,
          memberId: d.member_id || null,
          amount: d.amount,
          fundCashDelta,
          memberBalanceDelta,
          paymentMethod: d.payment_method,
          referenceCode: d.reference_code,
          description: d.description,
          idempotencyKey: d.idempotency_key || null,
          occurredAt: d.occurred_at || new Date().toISOString(),
          createdBy: req.admin.username,
        });

        if (!duplicate) {
          await writeAuditLog(tx, {
            action: `LEDGER_${d.entry_type}`,
            entityType: 'ledger_entry',
            entityId: entry.id,
            actor: req.admin.username,
            reason: d.description,
            after: entry,
            ip: getClientIp(req),
          });
        }

        return { entry, duplicate, warnings };
      });

      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // Batch fund contribution for multiple members atomically
  router.post('/ledger/batch', async (req, res) => {
    const batchSchema = z.object({
      member_ids: z.array(z.number().int().positive()).min(1, 'Chọn ít nhất 1 thành viên').max(200),
      amount: z.number().int().min(1, 'Số tiền phải lớn hơn 0').max(500_000_000),
      payment_method: z.enum(['CASH', 'TRANSFER']).default('TRANSFER'),
      description: z.string().trim().min(2, 'Vui lòng nhập diễn giải').max(300),
      idempotency_key: z.string().trim().min(8).max(120).optional(),
    });
    const parsed = batchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu thu quỹ hàng loạt không hợp lệ.' });
    }

    const d = parsed.data;
    const uniqueIds = [...new Set(d.member_ids)];

    try {
      const result = await withTransaction(db, async (tx) => {
        const nowIso = new Date().toISOString();
        const created = [];
        let duplicates = 0;

        for (const mId of uniqueIds) {
          const member = await tx.get('SELECT id, name FROM members WHERE id = ?', mId);
          if (!member) {
            const err = new Error(`Không tìm thấy thành viên #${mId}.`);
            err.status = 404;
            throw err;
          }

          const { entry, duplicate } = await insertLedgerEntry(tx, {
            entryType: 'FUND_CONTRIBUTION',
            memberId: mId,
            amount: d.amount,
            fundCashDelta: d.amount,
            memberBalanceDelta: d.amount,
            paymentMethod: d.payment_method,
            description: d.description,
            idempotencyKey: d.idempotency_key ? `${d.idempotency_key}:m:${mId}` : null,
            occurredAt: nowIso,
            createdBy: req.admin.username,
          });

          if (duplicate) {
            duplicates += 1;
          } else {
            created.push(entry);
          }
        }

        if (created.length > 0) {
          await writeAuditLog(tx, {
            action: 'LEDGER_BATCH_CONTRIBUTION',
            entityType: 'ledger_entry',
            entityId: `${created.length}_members`,
            actor: req.admin.username,
            reason: d.description,
            after: {
              count: created.length,
              amountPerMember: d.amount,
              totalAmount: created.length * d.amount,
              memberIds: uniqueIds,
            },
            ip: getClientIp(req),
          });
        }

        return {
          count: created.length,
          totalAmount: created.length * d.amount,
          duplicates,
        };
      });

      res.status(result.count > 0 ? 201 : 200).json(result);
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.post('/ledger/:id/reverse', async (req, res) => {
    const id = Number(req.params.id);
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 3) {
      return res.status(400).json({ error: 'Vui lòng nhập lý do đảo bút toán (tối thiểu 3 ký tự).' });
    }

    try {
      const result = await withTransaction(db, async (tx) => {
        const orig = await tx.get('SELECT * FROM ledger_entries WHERE id = ?', id);
        if (!orig) {
          const err = new Error('Không tìm thấy giao dịch gốc.');
          err.status = 404;
          throw err;
        }
        if (orig.entry_type === 'REVERSAL') {
          const err = new Error('Không thể đảo ngược một bút toán đảo.');
          err.status = 400;
          throw err;
        }
        if (orig.session_id) {
          const err = new Error('Giao dịch thuộc buổi đánh đã chốt. Vui lòng dùng "Tạo điều chỉnh quyết toán" tại trang buổi đánh để đảm bảo đồng bộ báo cáo.');
          err.status = 409;
          throw err;
        }
        const already = await tx.get('SELECT id, code FROM ledger_entries WHERE reversal_of_id = ?', id);
        if (already) {
          const err = new Error(`Giao dịch này đã được đảo trước đó bởi ${already.code}.`);
          err.status = 409;
          throw err;
        }

        const { entry } = await insertLedgerEntry(tx, {
          entryType: 'REVERSAL',
          memberId: orig.member_id,
          sessionId: null,
          amount: orig.amount,
          fundCashDelta: -Number(orig.fund_cash_delta),
          memberBalanceDelta: -Number(orig.member_balance_delta),
          paymentMethod: 'INTERNAL',
          description: `Đảo bút toán ${orig.code}: ${reason}`,
          reversalOfId: orig.id,
          idempotencyKey: `reverse:${orig.id}`,
          occurredAt: new Date().toISOString(),
          createdBy: req.admin.username,
        });

        await writeAuditLog(tx, {
          action: 'LEDGER_REVERSAL',
          entityType: 'ledger_entry',
          entityId: entry.id,
          actor: req.admin.username,
          reason,
          before: orig,
          after: entry,
          ip: getClientIp(req),
        });

        return entry;
      });
      res.status(201).json({ entry: result });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  });

  // ==================== SETTINGS ====================
  router.get('/settings', async (_req, res) => {
    res.json({ settings: await getSettings(db) });
  });

  router.put('/settings/:key', async (req, res) => {
    const key = req.params.key;
    if (!['club_info', 'defaults', 'bank_info'].includes(key)) {
      return res.status(400).json({ error: 'Khóa cài đặt không hợp lệ.' });
    }
    const before = (await getSettings(db))[key] || {};
    const after = req.body && typeof req.body === 'object' ? req.body : {};
    await db.run(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`,
      key,
      JSON.stringify(after)
    );

    await writeAuditLog(db, {
      action: 'SETTINGS_UPDATE',
      entityType: 'settings',
      entityId: key,
      actor: req.admin.username,
      before,
      after,
      ip: getClientIp(req),
    });

    res.json({ settings: await getSettings(db) });
  });

  // ==================== AUDIT LOG & INTEGRITY ====================
  router.get('/audit-logs', async (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 80)));
    const logs = await db.all('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?', limit);
    res.json({ logs });
  });

  router.get('/integrity-check', async (_req, res) => {
    res.json(await runIntegrityCheck(db));
  });

  // ==================== BACKUP & EXPORTS ====================
  router.post('/backup', async (req, res) => {
    try {
      const info = await createBackupFile(db);
      await writeAuditLog(db, {
        action: 'BACKUP_CREATE',
        entityType: 'database',
        entityId: info.fileName,
        actor: req.admin.username,
        after: { fileName: info.fileName, size: info.size },
        ip: getClientIp(req),
      });
      res.json({ backup: info });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/backups', (_req, res) => {
    if (db.isRemote) return res.json({ backups: [] });
    const dir = getBackupDir();
    if (!fs.existsSync(dir)) return res.json({ backups: [] });
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.sqlite'))
      .map((f) => {
        const stat = fs.statSync(`${dir}/${f}`);
        return { fileName: f, size: stat.size, createdAt: stat.mtime.toISOString() };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ backups: files });
  });

  router.get('/backup/download', async (req, res) => {
    try {
      const info = await createBackupFile(db);
      await writeAuditLog(db, {
        action: 'BACKUP_DOWNLOAD',
        entityType: 'database',
        entityId: info.fileName,
        actor: req.admin.username,
        ip: getClientIp(req),
      });
      res.download(info.destPath, info.fileName);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/export/json', async (req, res) => {
    const [
      integrity,
      settings,
      members,
      sessions,
      session_court_attendance,
      session_food_attendance,
      session_expenses,
      session_drink_items,
      session_settlements,
      session_settlement_lines,
      ledger_entries,
      audit_logs,
    ] = await Promise.all([
      runIntegrityCheck(db),
      getSettings(db),
      db.all('SELECT * FROM members ORDER BY id'),
      db.all('SELECT * FROM sessions ORDER BY id'),
      db.all('SELECT * FROM session_court_attendance ORDER BY id'),
      db.all('SELECT * FROM session_food_attendance ORDER BY id'),
      db.all('SELECT * FROM session_expenses ORDER BY id'),
      db.all('SELECT * FROM session_drink_items ORDER BY id'),
      db.all('SELECT * FROM session_settlements ORDER BY id'),
      db.all('SELECT * FROM session_settlement_lines ORDER BY id'),
      db.all('SELECT * FROM ledger_entries ORDER BY id'),
      db.all('SELECT * FROM audit_logs ORDER BY id'),
    ]);

    const payload = {
      exportedAt: new Date().toISOString(),
      version: '1.0',
      integrity,
      settings,
      members,
      sessions,
      session_court_attendance,
      session_food_attendance,
      session_expenses,
      session_drink_items,
      session_settlements,
      session_settlement_lines,
      ledger_entries,
      audit_logs,
    };
    await writeAuditLog(db, {
      action: 'EXPORT_JSON',
      entityType: 'database',
      entityId: 'json',
      actor: req.admin.username,
      ip: getClientIp(req),
    });
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="quy-cau-long-${stamp}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  });

  router.get('/export/csv/:type', async (req, res) => {
    const type = req.params.type;
    const stamp = new Date().toISOString().slice(0, 10);
    let rows = [];
    let headers = [];

    if (type === 'ledger') {
      headers = ['Mã GD', 'Thời gian', 'Loại GD', 'Thành viên', 'Buổi', 'Số tiền', 'Δ Quỹ thực tế', 'Δ Số dư TV', 'Phương thức', 'Mã tham chiếu', 'Diễn giải', 'Người tạo'];
      rows = (await db.all(`
        SELECT l.code, l.occurred_at, l.entry_type, COALESCE(m.name, '') AS member_name,
               COALESCE(s.code, '') AS session_code, l.amount, l.fund_cash_delta,
               l.member_balance_delta, l.payment_method, COALESCE(l.reference_code, '') AS ref,
               l.description, l.created_by
        FROM ledger_entries l
        LEFT JOIN members m ON m.id = l.member_id
        LEFT JOIN sessions s ON s.id = l.session_id
        ORDER BY l.id DESC
      `)).map((r) => [
        r.code, r.occurred_at, r.entry_type, r.member_name, r.session_code,
        r.amount, r.fund_cash_delta, r.member_balance_delta, r.payment_method,
        r.ref, r.description, r.created_by,
      ]);
    } else if (type === 'members') {
      headers = ['ID', 'Tên', 'Biệt danh', 'Giới tính', 'SĐT', 'Trạng thái', 'Số dư hiện tại', 'Tổng đã đóng', 'Tổng đã ứng', 'Tổng đã hoàn'];
      const summary = await getFundSummary(db);
      rows = summary.memberBalances.map((m) => [
        m.id, m.name, m.nickname || '', m.gender === 'MALE' ? 'Nam' : 'Nữ',
        m.phone || '', m.is_active ? 'Hoạt động' : 'Ngưng',
        m.balance, m.total_contributed, m.total_advanced, m.total_refunded,
      ]);
    } else if (type === 'sessions') {
      headers = ['Mã buổi', 'Ngày', 'Tên buổi', 'Địa điểm', 'Trạng thái', 'Nam x2 cầu', 'Phiên bản', 'Số người đánh', 'Số người ăn', 'Tổng chi phí'];
      rows = (await db.all(`
        SELECT s.*,
          (SELECT COALESCE(SUM(1 + a.guest_male_count + a.guest_female_count + a.guest_unspecified_count), 0)
           FROM session_court_attendance a WHERE a.session_id = s.id AND a.present = 1) AS players,
          (SELECT COALESCE(SUM(1 + f.guest_count), 0)
           FROM session_food_attendance f WHERE f.session_id = s.id AND f.present = 1) AS diners,
          (SELECT COALESCE(SUM(e.amount), 0) FROM session_expenses e WHERE e.session_id = s.id) AS total_exp
        FROM sessions s WHERE s.is_deleted = 0 ORDER BY s.play_date DESC, s.id DESC
      `)).map((s) => [
        s.code, s.play_date, s.title, s.location || '', s.status,
        s.shuttle_male_x2 ? 'Có' : 'Không', s.settlement_version,
        s.players, s.diners, s.total_exp,
      ]);
    } else {
      return res.status(400).json({ error: 'Loại CSV không hợp lệ (ledger | members | sessions).' });
    }

    const csv = '\uFEFF' + [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="quy-cau-long-${type}-${stamp}.csv"`);
    res.send(csv);
  });

  router.get('/analytics', requireAdmin(db), async (_req, res) => {
    const [totalsRow, topVisitors, recentLogs] = await Promise.all([
      db.get(`
        SELECT
          SUM(CASE WHEN action = 'app_open' AND date(created_at, '+7 hours') = date('now', '+7 hours') THEN 1 ELSE 0 END) AS visits_today,
          SUM(CASE WHEN action = 'app_open' AND datetime(created_at) >= datetime('now', '-7 days') THEN 1 ELSE 0 END) AS visits_week,
          SUM(CASE WHEN action = 'app_open' AND datetime(created_at) >= datetime('now', '-30 days') THEN 1 ELSE 0 END) AS visits_month,
          SUM(CASE WHEN action = 'app_open' THEN 1 ELSE 0 END) AS visits_all,
          COUNT(DISTINCT CASE WHEN datetime(created_at) >= datetime('now', '-30 days') THEN device_id END) AS unique_devices_month,
          COUNT(DISTINCT CASE WHEN datetime(created_at) >= datetime('now', '-30 days') AND member_id IS NOT NULL THEN member_id END) AS unique_members_month
        FROM activity_logs
      `),
      db.all(`
        SELECT
          a.member_id,
          COALESCE(m.name, MAX(a.member_name), 'Khách') AS name,
          COALESCE(m.avatar_color, '#64748b') AS avatar_color,
          SUM(CASE WHEN a.action = 'app_open' THEN 1 ELSE 0 END) AS visits_count,
          COUNT(*) AS actions_count,
          MAX(a.created_at) AS last_seen_at
        FROM activity_logs a
        LEFT JOIN members m ON m.id = a.member_id
        WHERE datetime(a.created_at) >= datetime('now', '-30 days')
          AND a.member_id IS NOT NULL
        GROUP BY a.member_id
        ORDER BY visits_count DESC, actions_count DESC, last_seen_at DESC
        LIMIT 10
      `),
      db.all(`
        SELECT
          a.id,
          a.device_id,
          a.member_id,
          COALESCE(m.name, a.member_name, 'Khách') AS member_name,
          COALESCE(m.avatar_color, '#64748b') AS avatar_color,
          a.action,
          a.target_id,
          a.meta_json,
          a.created_at
        FROM activity_logs a
        LEFT JOIN members m ON m.id = a.member_id
        ORDER BY a.id DESC
        LIMIT 40
      `),
    ]);

    res.json({
      totals: {
        visitsToday: Number(totalsRow?.visits_today || 0),
        visitsWeek: Number(totalsRow?.visits_week || 0),
        visitsMonth: Number(totalsRow?.visits_month || 0),
        visitsAll: Number(totalsRow?.visits_all || 0),
        uniqueDevicesMonth: Number(totalsRow?.unique_devices_month || 0),
        uniqueMembersMonth: Number(totalsRow?.unique_members_month || 0),
      },
      topVisitors: topVisitors.map((v) => ({
        member_id: Number(v.member_id),
        name: v.name,
        avatar_color: v.avatar_color,
        visits_count: Number(v.visits_count || 0),
        actions_count: Number(v.actions_count || 0),
        last_seen_at: v.last_seen_at,
      })),
      recentLogs: recentLogs.map((l) => {
        let meta = null;
        if (l.meta_json) {
          try {
            meta = JSON.parse(l.meta_json);
          } catch {}
        }
        return {
          id: Number(l.id),
          device_id: l.device_id,
          member_id: l.member_id ? Number(l.member_id) : null,
          member_name: l.member_name,
          avatar_color: l.avatar_color,
          action: l.action,
          target_id: l.target_id,
          meta,
          created_at: l.created_at,
        };
      }),
    });
  });

  router.post('/analytics/reset', requireAdmin(db), async (req, res) => {
    const actor = req.admin.display_name || req.admin.username;
    try {
      const countRow = await db.get('SELECT COUNT(*) AS cnt FROM activity_logs');
      const deletedCount = Number(countRow?.cnt || 0);
      await db.run('DELETE FROM activity_logs');
      await writeAuditLog(db, {
        action: 'ANALYTICS_RESET',
        entityType: 'activity_logs',
        entityId: 'all',
        actor,
        after: { deletedCount },
        ip: getClientIp(req),
      });
      res.json({ ok: true, deletedCount });
    } catch (err) {
      res.status(500).json({ error: err?.message || 'Không reset được bộ đếm.' });
    }
  });

  // Payment reports queue ("Tôi đã chuyển khoản") — Admin only
  router.get('/payment-reports', requireAdmin(db), async (_req, res) => {
    const rows = await db.all(`
      SELECT
        pr.*,
        COALESCE(m.name, pr.member_name, 'Thành viên') AS display_name,
        COALESCE(m.avatar_color, '#2563eb') AS avatar_color
      FROM payment_reports pr
      LEFT JOIN members m ON m.id = pr.member_id
      ORDER BY
        CASE WHEN pr.status = 'PENDING' THEN 0 ELSE 1 END ASC,
        pr.id DESC
      LIMIT 40
    `);
    res.json({
      reports: rows.map((r) => ({
        id: Number(r.id),
        member_id: Number(r.member_id),
        member_name: r.display_name,
        avatar_color: r.avatar_color,
        amount: Number(r.amount),
        note: r.note,
        status: r.status,
        ledger_entry_id: r.ledger_entry_id ? Number(r.ledger_entry_id) : null,
        reviewed_by: r.reviewed_by,
        reviewed_at: r.reviewed_at,
        created_at: r.created_at,
      })),
      pendingCount: rows.filter((r) => r.status === 'PENDING').length,
    });
  });

  router.post('/payment-reports/:id/approve', requireAdmin(db), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'ID không hợp lệ.' });
    }
    const actor = req.admin.display_name || req.admin.username;
    try {
      const result = await withTransaction(db, async (tx) => {
        const report = await tx.get('SELECT * FROM payment_reports WHERE id = ?', id);
        if (!report) {
          throw new Error('Không tìm thấy yêu cầu.');
        }
        if (report.status !== 'PENDING') {
          throw new Error('Yêu cầu này đã được xử lý trước đó.');
        }
        const member = await tx.get('SELECT id, name FROM members WHERE id = ?', report.member_id);
        if (!member) {
          throw new Error('Thành viên không còn tồn tại.');
        }
        const desc = report.note
          ? `Nộp Quỹ (${report.note})`
          : 'Nộp Quỹ (duyệt từ báo chuyển khoản)';

        const { entry } = await insertLedgerEntry(tx, {
          entryType: 'FUND_CONTRIBUTION',
          memberId: report.member_id,
          amount: Number(report.amount),
          fundCashDelta: Number(report.amount),
          memberBalanceDelta: Number(report.amount),
          paymentMethod: 'TRANSFER',
          description: desc,
          createdBy: actor,
        });

        await tx.run(
          `UPDATE payment_reports
           SET status = 'APPROVED', ledger_entry_id = ?, reviewed_by = ?, reviewed_at = datetime('now')
           WHERE id = ?`,
          entry.id,
          actor,
          id
        );

        await writeAuditLog(tx, {
          action: 'PAYMENT_REPORT_APPROVE',
          entityType: 'payment_report',
          entityId: id,
          actor,
          after: { memberId: report.member_id, amount: report.amount, ledgerEntryId: entry.id },
          ip: getClientIp(req),
        });

        return { entry };
      });
      res.json({ ok: true, entry: result.entry });
    } catch (err) {
      res.status(400).json({ error: err?.message || 'Không thể duyệt yêu cầu.' });
    }
  });

  router.post('/payment-reports/:id/reject', requireAdmin(db), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'ID không hợp lệ.' });
    }
    const actor = req.admin.display_name || req.admin.username;
    try {
      await withTransaction(db, async (tx) => {
        const report = await tx.get('SELECT * FROM payment_reports WHERE id = ?', id);
        if (!report) {
          throw new Error('Không tìm thấy yêu cầu.');
        }
        if (report.status !== 'PENDING') {
          throw new Error('Yêu cầu này đã được xử lý trước đó.');
        }
        await tx.run(
          `UPDATE payment_reports
           SET status = 'REJECTED', reviewed_by = ?, reviewed_at = datetime('now')
           WHERE id = ?`,
          actor,
          id
        );
        await writeAuditLog(tx, {
          action: 'PAYMENT_REPORT_REJECT',
          entityType: 'payment_report',
          entityId: id,
          actor,
          after: { memberId: report.member_id, amount: report.amount },
          ip: getClientIp(req),
        });
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err?.message || 'Không thể từ chối yêu cầu.' });
    }
  });

  return router;
}
