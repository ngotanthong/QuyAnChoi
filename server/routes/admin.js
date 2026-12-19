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

function ensureDraftSession(db, sessionId) {
  const s = db.prepare('SELECT * FROM sessions WHERE id = ? AND is_deleted = 0').get(sessionId);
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

function syncDrinkExpenseAmount(db, expenseId) {
  if (!expenseId) return;
  const exp = db.prepare('SELECT id, category FROM session_expenses WHERE id = ?').get(expenseId);
  if (!exp || exp.category !== 'DRINK') return;
  const row = db.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM session_drink_items WHERE expense_id = ?').get(expenseId);
  db.prepare(`UPDATE session_expenses SET amount = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(row.total, expenseId);
}

export function createAdminRouter(db) {
  const router = express.Router();
  router.use(requireAdmin(db));

  // ==================== MEMBERS ====================
  router.get('/members', (_req, res) => {
    const summary = getFundSummary(db);
    res.json({ members: summary.memberBalances });
  });

  router.post('/members', (req, res) => {
    const parsed = memberSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu thành viên không hợp lệ.' });
    }
    const { name, nickname, phone, gender, note, avatar_color } = parsed.data;
    const dup = db.prepare('SELECT id, name FROM members WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))').get(name);
    if (dup && !req.body.confirmDuplicate) {
      return res.status(409).json({
        error: `Đã có thành viên tên "${dup.name}". Bạn có chắc muốn tạo trùng tên không?`,
        duplicate: true,
      });
    }
    const color = avatar_color || AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    const r = db.prepare(`
      INSERT INTO members (name, nickname, phone, gender, is_active, note, avatar_color)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `).run(name, nickname || null, phone || null, gender, note || null, color);
    const member = db.prepare('SELECT * FROM members WHERE id = ?').get(r.lastInsertRowid);

    writeAuditLog(db, {
      action: 'MEMBER_CREATE',
      entityType: 'member',
      entityId: member.id,
      actor: req.admin.username,
      after: member,
      ip: getClientIp(req),
    });

    res.status(201).json({ member });
  });

  router.put('/members/:id', (req, res) => {
    const id = Number(req.params.id);
    const before = db.prepare('SELECT * FROM members WHERE id = ?').get(id);
    if (!before) return res.status(404).json({ error: 'Không tìm thấy thành viên.' });

    const parsed = memberSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' });
    }
    const d = parsed.data;
    db.prepare(`
      UPDATE members
      SET name = ?, nickname = ?, phone = ?, gender = ?, note = ?, is_active = ?, avatar_color = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      d.name ?? before.name,
      d.nickname !== undefined ? (d.nickname || null) : before.nickname,
      d.phone !== undefined ? (d.phone || null) : before.phone,
      d.gender ?? before.gender,
      d.note !== undefined ? (d.note || null) : before.note,
      d.is_active !== undefined ? (d.is_active ? 1 : 0) : before.is_active,
      d.avatar_color ?? before.avatar_color,
      id
    );
    const after = db.prepare('SELECT * FROM members WHERE id = ?').get(id);

    writeAuditLog(db, {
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
  router.post('/sessions', (req, res) => {
    const parsed = sessionCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Thông tin buổi đánh không hợp lệ.' });
    }
    const d = parsed.data;
    const dup = db.prepare(`
      SELECT id, code, title FROM sessions
      WHERE is_deleted = 0 AND play_date = ? AND LOWER(TRIM(COALESCE(location, ''))) = LOWER(TRIM(?))
    `).get(d.play_date, d.location || '');
    if (dup && !req.body.confirmDuplicate) {
      return res.status(409).json({
        error: `Đã có buổi đánh "${dup.title}" (${dup.code}) cùng ngày và địa điểm. Vẫn muốn tạo thêm?`,
        duplicate: true,
      });
    }

    const code = generateSessionCode(db, d.play_date);
    const r = db.prepare(`
      INSERT INTO sessions (code, title, play_date, start_time, end_time, location, court_count, shuttle_male_x2, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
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
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(r.lastInsertRowid);

    writeAuditLog(db, {
      action: 'SESSION_CREATE',
      entityType: 'session',
      entityId: session.id,
      actor: req.admin.username,
      after: session,
      ip: getClientIp(req),
    });

    res.status(201).json({ session });
  });

  router.put('/sessions/:id', (req, res) => {
    const id = Number(req.params.id);
    const before = ensureDraftSession(db, id);
    const parsed = sessionCreateSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' });
    }
    const d = parsed.data;
    db.prepare(`
      UPDATE sessions
      SET title = ?, play_date = ?, start_time = ?, end_time = ?, location = ?,
          court_count = ?, shuttle_male_x2 = ?, notes = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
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
    const full = loadSessionFullData(db, id);
    writeAuditLog(db, {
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

  // Delete DRAFT session freely, or SETTLED session ONLY if no member payment/refund occurred after settling
  router.delete('/sessions/:id', (req, res) => {
    const id = Number(req.params.id);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : null;
    try {
      const result = deleteSessionAtomic(db, {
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

  // Independent court attendance upsert
  router.put('/sessions/:id/attendance/court', (req, res) => {
    const id = Number(req.params.id);
    ensureDraftSession(db, id);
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
      db.prepare('DELETE FROM session_court_attendance WHERE session_id = ? AND member_id = ?').run(id, d.member_id);
    } else {
      db.prepare(`
        INSERT INTO session_court_attendance
          (session_id, member_id, present, guest_male_count, guest_female_count, guest_unspecified_count, guest_note, updated_at)
        VALUES (?, ?, 1, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(session_id, member_id) DO UPDATE SET
          present = 1,
          guest_male_count = excluded.guest_male_count,
          guest_female_count = excluded.guest_female_count,
          guest_unspecified_count = excluded.guest_unspecified_count,
          guest_note = excluded.guest_note,
          updated_at = datetime('now')
      `).run(id, d.member_id, d.guest_male_count, d.guest_female_count, d.guest_unspecified_count, d.guest_note || null);
    }
    res.json(loadSessionFullData(db, id));
  });

  // Independent food attendance upsert
  router.put('/sessions/:id/attendance/food', (req, res) => {
    const id = Number(req.params.id);
    ensureDraftSession(db, id);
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
      db.prepare('DELETE FROM session_food_attendance WHERE session_id = ? AND member_id = ?').run(id, d.member_id);
    } else {
      db.prepare(`
        INSERT INTO session_food_attendance (session_id, member_id, present, guest_count, guest_note, updated_at)
        VALUES (?, ?, 1, ?, ?, datetime('now'))
        ON CONFLICT(session_id, member_id) DO UPDATE SET
          present = 1,
          guest_count = excluded.guest_count,
          guest_note = excluded.guest_note,
          updated_at = datetime('now')
      `).run(id, d.member_id, d.guest_count, d.guest_note || null);
    }
    res.json(loadSessionFullData(db, id));
  });

  // Quick copy court attendance to food attendance (user action, still independent afterward)
  router.post('/sessions/:id/attendance/copy-court-to-food', (req, res) => {
    const id = Number(req.params.id);
    ensureDraftSession(db, id);
    withTransaction(db, () => {
      const court = db.prepare('SELECT * FROM session_court_attendance WHERE session_id = ? AND present = 1').all(id);
      const upsert = db.prepare(`
        INSERT INTO session_food_attendance (session_id, member_id, present, guest_count, guest_note, updated_at)
        VALUES (?, ?, 1, ?, ?, datetime('now'))
        ON CONFLICT(session_id, member_id) DO NOTHING
      `);
      for (const r of court) {
        const g = (r.guest_male_count || 0) + (r.guest_female_count || 0) + (r.guest_unspecified_count || 0);
        upsert.run(id, r.member_id, g, r.guest_note || null);
      }
    });
    res.json(loadSessionFullData(db, id));
  });

  // Session expenses CRUD (DRAFT only)
  router.post('/sessions/:id/expenses', (req, res) => {
    const id = Number(req.params.id);
    ensureDraftSession(db, id);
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

    db.prepare(`
      INSERT INTO session_expenses
        (session_id, category, title, amount, payer_type, payer_member_id, allocation_rule, allocation_config_json, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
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
    res.status(201).json(loadSessionFullData(db, id));
  });

  router.put('/sessions/:id/expenses/:expId', (req, res) => {
    const id = Number(req.params.id);
    const expId = Number(req.params.expId);
    ensureDraftSession(db, id);
    const before = db.prepare('SELECT * FROM session_expenses WHERE id = ? AND session_id = ?').get(expId, id);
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

    db.prepare(`
      UPDATE session_expenses
      SET category = ?, title = ?, amount = ?, payer_type = ?, payer_member_id = ?,
          allocation_rule = ?, allocation_config_json = ?, note = ?, updated_at = datetime('now')
      WHERE id = ? AND session_id = ?
    `).run(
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
    res.json(loadSessionFullData(db, id));
  });

  router.delete('/sessions/:id/expenses/:expId', (req, res) => {
    const id = Number(req.params.id);
    const expId = Number(req.params.expId);
    ensureDraftSession(db, id);
    withTransaction(db, () => {
      db.prepare('DELETE FROM session_drink_items WHERE expense_id = ? AND session_id = ?').run(expId, id);
      db.prepare('DELETE FROM session_expenses WHERE id = ? AND session_id = ?').run(expId, id);
    });
    res.json(loadSessionFullData(db, id));
  });

  // Drink items CRUD (auto-creates/syncs DRINK expense when desired)
  router.post('/sessions/:id/drinks', (req, res) => {
    const id = Number(req.params.id);
    ensureDraftSession(db, id);
    const parsed = drinkItemSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu nước uống không hợp lệ.' });
    }
    const d = parsed.data;
    const autoCreateExpense = req.body.autoSyncExpense !== false;

    withTransaction(db, () => {
      let expenseId = d.expense_id || null;
      if (!expenseId) {
        const existingDrinkExp = db.prepare(`
          SELECT id FROM session_expenses WHERE session_id = ? AND category = 'DRINK' ORDER BY id ASC LIMIT 1
        `).get(id);
        if (existingDrinkExp) {
          expenseId = existingDrinkExp.id;
        } else {
          const payerType = req.body.payer_type === 'MEMBER' && req.body.payer_member_id ? 'MEMBER' : 'FUND';
          const payerId = payerType === 'MEMBER' ? Number(req.body.payer_member_id) : null;
          const r = db.prepare(`
            INSERT INTO session_expenses (session_id, category, title, amount, payer_type, payer_member_id, allocation_rule, allocation_config_json)
            VALUES (?, 'DRINK', 'Nước uống', 0, ?, ?, 'DRINK_BY_ITEM', '{}')
          `).run(id, payerType, payerId);
          expenseId = Number(r.lastInsertRowid);
        }
      }

      const lineTotal = d.quantity * d.unit_price;
      db.prepare(`
        INSERT INTO session_drink_items (session_id, expense_id, member_id, drink_name, quantity, unit_price, amount, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, expenseId, d.member_id, d.drink_name, d.quantity, d.unit_price, lineTotal, d.note || null);

      if (autoCreateExpense) syncDrinkExpenseAmount(db, expenseId);
    });

    res.status(201).json(loadSessionFullData(db, id));
  });

  router.delete('/sessions/:id/drinks/:drinkId', (req, res) => {
    const id = Number(req.params.id);
    const drinkId = Number(req.params.drinkId);
    ensureDraftSession(db, id);
    withTransaction(db, () => {
      const item = db.prepare('SELECT * FROM session_drink_items WHERE id = ? AND session_id = ?').get(drinkId, id);
      if (item) {
        db.prepare('DELETE FROM session_drink_items WHERE id = ?').run(drinkId);
        if (req.query.syncExpense !== 'false' && item.expense_id) {
          syncDrinkExpenseAmount(db, item.expense_id);
        }
      }
    });
    res.json(loadSessionFullData(db, id));
  });

  // Settle session atomically
  router.post('/sessions/:id/settle', (req, res) => {
    const id = Number(req.params.id);
    try {
      const data = settleSessionAtomic(db, {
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

  // Adjust an already-settled session atomically with mandatory reason & audit log
  router.post('/sessions/:id/adjust', (req, res) => {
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
      const data = adjustSettledSessionAtomic(db, {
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
  router.post('/ledger', (req, res) => {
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
      const m = db.prepare('SELECT id, name FROM members WHERE id = ?').get(d.member_id);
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

    // Duplicate transaction heuristic check (within 2 minutes, same member + type + amount)
    if (!d.confirm_duplicate && !d.idempotency_key) {
      const recentDup = db.prepare(`
        SELECT id, code, description, created_at FROM ledger_entries
        WHERE entry_type = ? AND COALESCE(member_id, -1) = COALESCE(?, -1)
          AND amount = ?
          AND created_at >= datetime('now', '-2 minutes')
        LIMIT 1
      `).get(d.entry_type, d.member_id || null, d.amount);
      if (recentDup) {
        return res.status(409).json({
          error: `Phát hiện giao dịch tương tự vừa tạo (${recentDup.code}: ${recentDup.description}). Kiểm tra lại để tránh ghi trùng.`,
          duplicate: true,
        });
      }
    }

    try {
      const result = withTransaction(db, () => {
        const warnings = [];
        if (d.entry_type === 'MEMBER_REFUND' && d.member_id) {
          const bal = getMemberBalance(db, d.member_id);
          if (bal <= 0) {
            warnings.push('Thành viên hiện không có số dư dương (quỹ không nợ thành viên này).');
          } else if (d.amount > bal) {
            warnings.push(`Số tiền hoàn (${d.amount.toLocaleString('vi-VN')}₫) lớn hơn số dư dương hiện tại (${bal.toLocaleString('vi-VN')}₫).`);
          }
        }

        const { entry, duplicate } = insertLedgerEntry(db, {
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
          writeAuditLog(db, {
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

  // Reverse a ledger entry (never delete!)
  router.post('/ledger/:id/reverse', (req, res) => {
    const id = Number(req.params.id);
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 3) {
      return res.status(400).json({ error: 'Vui lòng nhập lý do đảo bút toán (tối thiểu 3 ký tự).' });
    }

    try {
      const result = withTransaction(db, () => {
        const orig = db.prepare('SELECT * FROM ledger_entries WHERE id = ?').get(id);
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
        const already = db.prepare('SELECT id, code FROM ledger_entries WHERE reversal_of_id = ?').get(id);
        if (already) {
          const err = new Error(`Giao dịch này đã được đảo trước đó bởi ${already.code}.`);
          err.status = 409;
          throw err;
        }

        const { entry } = insertLedgerEntry(db, {
          entryType: 'REVERSAL',
          memberId: orig.member_id,
          sessionId: null,
          amount: orig.amount,
          fundCashDelta: -orig.fund_cash_delta,
          memberBalanceDelta: -orig.member_balance_delta,
          paymentMethod: 'INTERNAL',
          description: `Đảo bút toán ${orig.code}: ${reason}`,
          reversalOfId: orig.id,
          idempotencyKey: `reverse:${orig.id}`,
          occurredAt: new Date().toISOString(),
          createdBy: req.admin.username,
        });

        writeAuditLog(db, {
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
  router.get('/settings', (_req, res) => {
    res.json({ settings: getSettings(db) });
  });

  router.put('/settings/:key', (req, res) => {
    const key = req.params.key;
    if (!['club_info', 'defaults', 'bank_info'].includes(key)) {
      return res.status(400).json({ error: 'Khóa cài đặt không hợp lệ.' });
    }
    const before = getSettings(db)[key] || {};
    const after = req.body && typeof req.body === 'object' ? req.body : {};
    db.prepare(`
      INSERT INTO app_settings (key, value_json, updated_at)
      VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')
    `).run(key, JSON.stringify(after));

    writeAuditLog(db, {
      action: 'SETTINGS_UPDATE',
      entityType: 'settings',
      entityId: key,
      actor: req.admin.username,
      before,
      after,
      ip: getClientIp(req),
    });

    res.json({ settings: getSettings(db) });
  });

  // ==================== AUDIT LOG & INTEGRITY ====================
  router.get('/audit-logs', (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 80)));
    const logs = db.prepare(`
      SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?
    `).all(limit);
    res.json({ logs });
  });

  router.get('/integrity-check', (_req, res) => {
    res.json(runIntegrityCheck(db));
  });

  // ==================== BACKUP & EXPORTS ====================
  router.post('/backup', (req, res) => {
    try {
      const info = createBackupFile(db);
      writeAuditLog(db, {
        action: 'BACKUP_CREATE',
        entityType: 'database',
        entityId: info.fileName,
        actor: req.admin.username,
        after: { fileName: info.fileName, size: info.size },
        ip: getClientIp(req),
      });
      res.json({ backup: info });
    } catch (err) {
      res.status(500).json({ error: `Không thể tạo bản sao lưu: ${err.message}` });
    }
  });

  router.get('/backups', (_req, res) => {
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

  router.get('/backup/download', (req, res) => {
    try {
      const info = createBackupFile(db);
      writeAuditLog(db, {
        action: 'BACKUP_DOWNLOAD',
        entityType: 'database',
        entityId: info.fileName,
        actor: req.admin.username,
        ip: getClientIp(req),
      });
      res.download(info.destPath, info.fileName);
    } catch (err) {
      res.status(500).json({ error: `Lỗi tải backup: ${err.message}` });
    }
  });

  router.get('/export/json', (req, res) => {
    const payload = {
      exportedAt: new Date().toISOString(),
      version: '1.0',
      integrity: runIntegrityCheck(db),
      settings: getSettings(db),
      members: db.prepare('SELECT * FROM members ORDER BY id').all(),
      sessions: db.prepare('SELECT * FROM sessions ORDER BY id').all(),
      session_court_attendance: db.prepare('SELECT * FROM session_court_attendance ORDER BY id').all(),
      session_food_attendance: db.prepare('SELECT * FROM session_food_attendance ORDER BY id').all(),
      session_expenses: db.prepare('SELECT * FROM session_expenses ORDER BY id').all(),
      session_drink_items: db.prepare('SELECT * FROM session_drink_items ORDER BY id').all(),
      session_settlements: db.prepare('SELECT * FROM session_settlements ORDER BY id').all(),
      session_settlement_lines: db.prepare('SELECT * FROM session_settlement_lines ORDER BY id').all(),
      ledger_entries: db.prepare('SELECT * FROM ledger_entries ORDER BY id').all(),
      audit_logs: db.prepare('SELECT * FROM audit_logs ORDER BY id').all(),
    };
    writeAuditLog(db, {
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

  router.get('/export/csv/:type', (req, res) => {
    const type = req.params.type;
    const stamp = new Date().toISOString().slice(0, 10);
    let rows = [];
    let headers = [];

    if (type === 'ledger') {
      headers = ['Mã GD', 'Thời gian', 'Loại GD', 'Thành viên', 'Buổi', 'Số tiền', 'Δ Quỹ thực tế', 'Δ Số dư TV', 'Phương thức', 'Mã tham chiếu', 'Diễn giải', 'Người tạo'];
      rows = db.prepare(`
        SELECT l.code, l.occurred_at, l.entry_type, COALESCE(m.name, '') AS member_name,
               COALESCE(s.code, '') AS session_code, l.amount, l.fund_cash_delta,
               l.member_balance_delta, l.payment_method, COALESCE(l.reference_code, '') AS ref,
               l.description, l.created_by
        FROM ledger_entries l
        LEFT JOIN members m ON m.id = l.member_id
        LEFT JOIN sessions s ON s.id = l.session_id
        ORDER BY l.id DESC
      `).all().map((r) => [
        r.code, r.occurred_at, r.entry_type, r.member_name, r.session_code,
        r.amount, r.fund_cash_delta, r.member_balance_delta, r.payment_method,
        r.ref, r.description, r.created_by,
      ]);
    } else if (type === 'members') {
      headers = ['ID', 'Tên', 'Biệt danh', 'Giới tính', 'SĐT', 'Trạng thái', 'Số dư hiện tại', 'Tổng đã đóng', 'Tổng đã ứng', 'Tổng đã hoàn'];
      const summary = getFundSummary(db);
      rows = summary.memberBalances.map((m) => [
        m.id, m.name, m.nickname || '', m.gender === 'MALE' ? 'Nam' : 'Nữ',
        m.phone || '', m.is_active ? 'Hoạt động' : 'Ngưng',
        m.balance, m.total_contributed, m.total_advanced, m.total_refunded,
      ]);
    } else if (type === 'sessions') {
      headers = ['Mã buổi', 'Ngày', 'Tên buổi', 'Địa điểm', 'Trạng thái', 'Nam x2 cầu', 'Phiên bản', 'Số người đánh', 'Số người ăn', 'Tổng chi phí'];
      rows = db.prepare(`
        SELECT s.*,
          (SELECT COALESCE(SUM(1 + a.guest_male_count + a.guest_female_count + a.guest_unspecified_count), 0)
           FROM session_court_attendance a WHERE a.session_id = s.id AND a.present = 1) AS players,
          (SELECT COALESCE(SUM(1 + f.guest_count), 0)
           FROM session_food_attendance f WHERE f.session_id = s.id AND f.present = 1) AS diners,
          (SELECT COALESCE(SUM(e.amount), 0) FROM session_expenses e WHERE e.session_id = s.id) AS total_exp
        FROM sessions s WHERE s.is_deleted = 0 ORDER BY s.play_date DESC, s.id DESC
      `).all().map((s) => [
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

  return router;
}
