import express from 'express';
import { getFundSummary, getSettings, loadSessionFullData } from '../ledger.js';

export function createPublicRouter(db) {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  router.get('/overview', async (_req, res) => {
    const [settings, summary, recentSessions, recentLedger] = await Promise.all([
      getSettings(db),
      getFundSummary(db),
      db.all(`
        SELECT
          s.*,
          (SELECT COALESCE(SUM(e.amount), 0) FROM session_expenses e WHERE e.session_id = s.id) AS total_expense,
          (SELECT COALESCE(SUM(1 + a.guest_male_count + a.guest_female_count + a.guest_unspecified_count), 0)
           FROM session_court_attendance a WHERE a.session_id = s.id AND a.present = 1) AS total_players,
          (SELECT COALESCE(SUM(1 + f.guest_count), 0)
           FROM session_food_attendance f WHERE f.session_id = s.id AND f.present = 1) AS total_diners
        FROM sessions s
        WHERE s.is_deleted = 0
        ORDER BY s.play_date DESC, s.id DESC
        LIMIT 6
      `),
      db.all(`
        SELECT l.id, l.code, l.entry_type, l.member_id, m.name AS member_name,
               l.session_id, l.amount, l.fund_cash_delta, l.member_balance_delta,
               l.payment_method, l.description, l.reversal_of_id, l.occurred_at, l.created_at
        FROM ledger_entries l
        LEFT JOIN members m ON m.id = l.member_id
        WHERE l.entry_type != 'SESSION_CHARGE'
        ORDER BY l.id DESC
        LIMIT 10
      `),
    ]);

    res.json({
      clubInfo: settings.club_info || {},
      bankInfo: settings.bank_info || {},
      defaults: settings.defaults || {},
      summary: {
        fundCashBalance: summary.fundCashBalance,
        totalReceivable: summary.totalReceivable,
        totalPayable: summary.totalPayable,
        netFundEquity: summary.netFundEquity,
        debtorsCount: summary.debtorsCount,
        creditorsCount: summary.creditorsCount,
        counts: summary.counts,
      },
      topDebtors: summary.memberBalances.filter((m) => m.balance < 0).slice(0, 5),
      topCreditors: summary.memberBalances
        .filter((m) => m.balance > 0)
        .sort((a, b) => b.balance - a.balance)
        .slice(0, 5),
      recentSessions,
      recentLedger,
    });
  });

  router.get('/members', async (_req, res) => {
    const summary = await getFundSummary(db);
    const members = summary.memberBalances.map((m) => ({
      id: m.id,
      name: m.name,
      nickname: m.nickname,
      gender: m.gender,
      is_active: m.is_active,
      avatar_color: m.avatar_color,
      created_at: m.created_at,
      balance: m.balance,
      total_contributed: m.total_contributed,
      total_advanced: m.total_advanced,
      total_refunded: m.total_refunded,
    }));
    res.json({ members });
  });

  router.get('/members/:id', async (req, res) => {
    const memberId = Number(req.params.id);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      return res.status(400).json({ error: 'ID thành viên không hợp lệ.' });
    }
    const member = await db.get(
      `SELECT id, name, nickname, gender, is_active, avatar_color, note, created_at
       FROM members WHERE id = ?`,
      memberId
    );
    if (!member) {
      return res.status(404).json({ error: 'Không tìm thấy thành viên.' });
    }

    const [ledger, attRow, settings] = await Promise.all([
      db.all(
        `SELECT l.id, l.code, l.entry_type, l.session_id, s.code AS session_code, s.title AS session_title,
                l.amount, l.fund_cash_delta, l.member_balance_delta, l.payment_method,
                l.description, l.reversal_of_id, l.occurred_at, l.created_at
         FROM ledger_entries l
         LEFT JOIN sessions s ON s.id = l.session_id
         WHERE l.member_id = ?
         ORDER BY l.id DESC`,
        memberId
      ),
      db.get(
        `SELECT COUNT(*) AS cnt FROM session_court_attendance a
         JOIN sessions s ON s.id = a.session_id
         WHERE a.member_id = ? AND a.present = 1 AND s.status = 'SETTLED' AND s.is_deleted = 0`,
        memberId
      ),
      getSettings(db),
    ]);

    const balance = ledger.reduce((acc, r) => acc + Number(r.member_balance_delta), 0);

    res.json({
      member: { ...member, balance, settledSessionsCount: Number(attRow?.cnt || 0) },
      ledger,
      bankInfo: settings.bank_info || {},
    });
  });

  router.get('/sessions', async (req, res) => {
    const status = req.query.status;
    let sql = `
      SELECT
        s.*,
        (SELECT COALESCE(SUM(e.amount), 0) FROM session_expenses e WHERE e.session_id = s.id) AS total_expense,
        (SELECT COALESCE(SUM(1 + a.guest_male_count + a.guest_female_count + a.guest_unspecified_count), 0)
         FROM session_court_attendance a WHERE a.session_id = s.id AND a.present = 1) AS total_players,
        (SELECT COALESCE(SUM(1 + f.guest_count), 0)
         FROM session_food_attendance f WHERE f.session_id = s.id AND f.present = 1) AS total_diners,
        (SELECT COUNT(*) FROM session_court_attendance a WHERE a.session_id = s.id AND a.present = 1) AS member_players
      FROM sessions s
    `;
    const params = [];
    const whereClauses = ['s.is_deleted = 0'];
    if (status === 'DRAFT' || status === 'SETTLED') {
      whereClauses.push('s.status = ?');
      params.push(status);
    }
    sql += ` WHERE ${whereClauses.join(' AND ')} ORDER BY s.play_date DESC, s.id DESC`;
    const sessions = await db.all(sql, ...params);
    res.json({ sessions });
  });

  router.get('/sessions/:id', async (req, res) => {
    const sessionId = Number(req.params.id);
    if (!Number.isInteger(sessionId) || sessionId <= 0) {
      return res.status(400).json({ error: 'ID buổi đánh không hợp lệ.' });
    }
    const data = await loadSessionFullData(db, sessionId);
    if (!data) {
      return res.status(404).json({ error: 'Không tìm thấy buổi đánh.' });
    }
    data.members = data.members.map((m) => ({
      id: m.id,
      name: m.name,
      nickname: m.nickname,
      gender: m.gender,
      is_active: m.is_active,
      avatar_color: m.avatar_color,
      current_balance: m.current_balance ?? 0,
    }));
    res.json(data);
  });

  router.get('/ledger', async (req, res) => {
    const entryType = req.query.entryType || '';
    const group = String(req.query.group || '').toUpperCase();
    const memberId = req.query.memberId ? Number(req.query.memberId) : null;
    const cashOnly = req.query.cashOnly === 'true';
    const search = String(req.query.q || '').trim();
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 50)));
    const offset = Math.max(0, Number(req.query.offset || 0));

    const where = [];
    const params = [];
    if (req.query.includeMemberCharges !== 'true' && !memberId) {
      where.push(`l.entry_type != 'SESSION_CHARGE'`);
    }
    if (group === 'THU') {
      where.push(`l.entry_type IN ('FUND_CONTRIBUTION', 'FUND_INCOME_OTHER')`);
    } else if (group === 'CHI') {
      where.push(`l.entry_type IN ('MEMBER_REFUND', 'FUND_DIRECT_EXPENSE', 'FUND_EXPENSE_OTHER', 'MEMBER_ADVANCE')`);
    } else if (entryType) {
      where.push('l.entry_type = ?');
      params.push(entryType);
    }
    if (memberId && Number.isInteger(memberId)) {
      where.push('l.member_id = ?');
      params.push(memberId);
    }
    if (cashOnly) {
      where.push('l.fund_cash_delta != 0');
    }
    if (search) {
      where.push('(l.description LIKE ? OR l.code LIKE ? OR l.reference_code LIKE ? OR m.name LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const [entries, totalRow, summary] = await Promise.all([
      db.all(
        `SELECT l.id, l.code, l.entry_type, l.member_id, m.name AS member_name,
                l.session_id, s.code AS session_code,
                l.amount, l.fund_cash_delta, l.member_balance_delta,
                l.payment_method, l.reference_code, l.description,
                l.reversal_of_id, l.occurred_at, l.created_by, l.created_at,
                (SELECT r.id FROM ledger_entries r WHERE r.reversal_of_id = l.id LIMIT 1) AS reversed_by_id
         FROM ledger_entries l
         LEFT JOIN members m ON m.id = l.member_id
         LEFT JOIN sessions s ON s.id = l.session_id
         ${whereSql}
         ORDER BY l.id DESC
         LIMIT ? OFFSET ?`,
        ...params,
        limit,
        offset
      ),
      db.get(
        `SELECT COUNT(*) AS cnt
         FROM ledger_entries l
         LEFT JOIN members m ON m.id = l.member_id
         ${whereSql}`,
        ...params
      ),
      getFundSummary(db),
    ]);

    res.json({
      entries,
      total: Number(totalRow?.cnt || 0),
      fundCashBalance: summary.fundCashBalance,
      totalReceivable: summary.totalReceivable,
      totalPayable: summary.totalPayable,
      netFundEquity: summary.netFundEquity,
    });
  });

  router.get('/stats', async (req, res) => {
    const months = Math.min(24, Math.max(3, Number(req.query.months || 6)));

    const [monthlyExpensesDesc, categoryTotals, topContributors, topAttendance, totalsRow] = await Promise.all([
      db.all(
        `SELECT
           substr(s.play_date, 1, 7) AS month,
           COUNT(DISTINCT s.id) AS sessions_count,
           COALESCE(SUM(CASE WHEN e.category = 'COURT' THEN e.amount ELSE 0 END), 0) AS court,
           COALESCE(SUM(CASE WHEN e.category = 'SHUTTLE' THEN e.amount ELSE 0 END), 0) AS shuttle,
           COALESCE(SUM(CASE WHEN e.category = 'FOOD' THEN e.amount ELSE 0 END), 0) AS food,
           COALESCE(SUM(CASE WHEN e.category = 'DRINK' THEN e.amount ELSE 0 END), 0) AS drink,
           COALESCE(SUM(CASE WHEN e.category = 'OTHER' THEN e.amount ELSE 0 END), 0) AS other,
           COALESCE(SUM(e.amount), 0) AS total
         FROM sessions s
         LEFT JOIN session_expenses e ON e.session_id = s.id
         WHERE s.status = 'SETTLED' AND s.is_deleted = 0
         GROUP BY substr(s.play_date, 1, 7)
         ORDER BY month DESC
         LIMIT ?`,
        months
      ),
      db.all(`
        SELECT
          e.category,
          COALESCE(SUM(e.amount), 0) AS total,
          COUNT(*) AS count
        FROM session_expenses e
        JOIN sessions s ON s.id = e.session_id
        WHERE s.status = 'SETTLED' AND s.is_deleted = 0
        GROUP BY e.category
      `),
      db.all(`
        SELECT
          m.id,
          m.name,
          m.avatar_color,
          COALESCE(SUM(
            CASE
              WHEN l.entry_type = 'FUND_CONTRIBUTION' THEN l.amount
              WHEN l.entry_type = 'REVERSAL' AND orig.entry_type = 'FUND_CONTRIBUTION' THEN -l.amount
              ELSE 0
            END
          ), 0) AS total_contributed,
          COUNT(CASE WHEN l.entry_type = 'FUND_CONTRIBUTION' AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reversal_of_id = l.id) THEN 1 END) AS contribution_count
        FROM members m
        LEFT JOIN ledger_entries l ON l.member_id = m.id
        LEFT JOIN ledger_entries orig ON orig.id = l.reversal_of_id
        WHERE m.is_active = 1
        GROUP BY m.id
        HAVING total_contributed > 0
        ORDER BY total_contributed DESC, m.name ASC
        LIMIT 10
      `),
      db.all(`
        SELECT
          m.id,
          m.name,
          m.avatar_color,
          COUNT(DISTINCT CASE WHEN s.status = 'SETTLED' AND s.is_deleted = 0 THEN a.session_id END) AS sessions_played,
          COALESCE(SUM(CASE WHEN s.status = 'SETTLED' AND s.is_deleted = 0 THEN (a.guest_male_count + a.guest_female_count + a.guest_unspecified_count) ELSE 0 END), 0) AS guests_brought
        FROM members m
        LEFT JOIN session_court_attendance a ON a.member_id = m.id AND a.present = 1
        LEFT JOIN sessions s ON s.id = a.session_id
        WHERE m.is_active = 1
        GROUP BY m.id
        HAVING sessions_played > 0
        ORDER BY sessions_played DESC, m.name ASC
        LIMIT 10
      `),
      db.get(`
        SELECT
          COUNT(DISTINCT CASE WHEN s.status = 'SETTLED' AND s.is_deleted = 0 THEN s.id END) AS settled_sessions,
          COALESCE((SELECT SUM(e.amount) FROM session_expenses e JOIN sessions ss ON ss.id = e.session_id WHERE ss.status = 'SETTLED' AND ss.is_deleted = 0), 0) AS total_spent,
          COALESCE((SELECT SUM(fund_cash_delta) FROM ledger_entries WHERE fund_cash_delta > 0), 0) AS total_cash_in,
          COALESCE((SELECT SUM(-fund_cash_delta) FROM ledger_entries WHERE fund_cash_delta < 0), 0) AS total_cash_out
        FROM sessions s
      `),
    ]);

    res.json({
      monthlyExpenses: [...monthlyExpensesDesc].reverse(),
      categoryTotals,
      topContributors: topContributors.map((r) => ({
        ...r,
        id: Number(r.id),
        total_contributed: Number(r.total_contributed || 0),
        contribution_count: Number(r.contribution_count || 0),
      })),
      topAttendance,
      totals: totalsRow,
    });
  });

  return router;
}
