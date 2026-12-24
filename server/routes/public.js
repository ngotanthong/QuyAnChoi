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

    const [
      monthlyExpensesDesc,
      categoryTotals,
      topContributors,
      topAttendance,
      totalsRow,
      settledSessionIds,
      streakAttendances,
      activeMembersForStreak,
    ] = await Promise.all([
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
      db.all(`
        SELECT id FROM sessions
        WHERE status = 'SETTLED' AND is_deleted = 0
        ORDER BY play_date DESC, id DESC
      `),
      db.all(`
        SELECT a.session_id, a.member_id
        FROM session_court_attendance a
        JOIN sessions s ON s.id = a.session_id
        JOIN members m ON m.id = a.member_id
        WHERE a.present = 1 AND s.status = 'SETTLED' AND s.is_deleted = 0 AND m.is_active = 1
      `),
      db.all(`
        SELECT id, name, avatar_color FROM members WHERE is_active = 1
      `),
    ]);

    const attendedBySession = new Map();
    for (const row of streakAttendances) {
      const sid = Number(row.session_id);
      if (!attendedBySession.has(sid)) attendedBySession.set(sid, new Set());
      attendedBySession.get(sid).add(Number(row.member_id));
    }

    const topStreaks = activeMembersForStreak
      .map((m) => {
        const mid = Number(m.id);
        let currentStreak = 0;
        let streakBroken = false;
        let bestStreak = 0;
        let running = 0;
        for (const s of settledSessionIds) {
          const present = attendedBySession.get(Number(s.id))?.has(mid) ?? false;
          if (present) {
            if (!streakBroken) currentStreak++;
            running++;
            if (running > bestStreak) bestStreak = running;
          } else {
            streakBroken = true;
            running = 0;
          }
        }
        const validCurrent = currentStreak >= 2 ? currentStreak : 0;
        const validBest = bestStreak >= 2 ? bestStreak : 0;
        return {
          id: mid,
          name: m.name,
          avatar_color: m.avatar_color,
          current_streak: validCurrent,
          best_streak: validBest,
        };
      })
      .filter((r) => r.best_streak >= 2)
      .sort((a, b) => b.current_streak - a.current_streak || b.best_streak - a.best_streak || a.name.localeCompare(b.name))
      .slice(0, 10);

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
      topStreaks,
      totals: totalsRow,
    });
  });

  // Weekly / Monthly activity & member status summary
  router.get('/stats/activity-summary', async (req, res) => {
    const period = req.query.period === 'week' ? 'week' : 'month';
    const offset = Math.min(0, Math.max(-36, Number(req.query.offset || 0) || 0));

    // Use UTC+7 (Vietnam) date as reference
    const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const pad2 = (n) => String(n).padStart(2, '0');
    const toISO = (d) => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;

    let startDate;
    let endDate;
    let label;

    if (period === 'week') {
      const day = vnNow.getUTCDay(); // 0=Sun..6=Sat
      const diffToMonday = day === 0 ? -6 : 1 - day;
      const monday = new Date(Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate() + diffToMonday + offset * 7));
      const sunday = new Date(Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate() + 6));
      startDate = toISO(monday);
      endDate = toISO(sunday);
      const fmt = (d) => `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`;
      label = offset === 0 ? `Tuần này (${fmt(monday)} – ${fmt(sunday)})` : offset === -1 ? `Tuần trước (${fmt(monday)} – ${fmt(sunday)})` : `Tuần ${fmt(monday)} – ${fmt(sunday)}`;
    } else {
      const first = new Date(Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth() + offset, 1));
      const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
      startDate = toISO(first);
      endDate = toISO(last);
      label = `Tháng ${pad2(first.getUTCMonth() + 1)}/${first.getUTCFullYear()}`;
    }

    const [sessionTotals, memberRows] = await Promise.all([
      db.get(
        `SELECT
           COUNT(DISTINCT s.id) AS sessions_count,
           COALESCE((
             SELECT SUM(e.amount)
             FROM session_expenses e
             JOIN sessions ss ON ss.id = e.session_id
             WHERE ss.status = 'SETTLED' AND ss.is_deleted = 0 AND ss.play_date >= ? AND ss.play_date <= ?
           ), 0) AS total_expense,
           COALESCE((
             SELECT SUM(1 + a.guest_male_count + a.guest_female_count + a.guest_unspecified_count)
             FROM session_court_attendance a
             JOIN sessions ss ON ss.id = a.session_id
             WHERE a.present = 1 AND ss.status = 'SETTLED' AND ss.is_deleted = 0 AND ss.play_date >= ? AND ss.play_date <= ?
           ), 0) AS total_players
         FROM sessions s
         WHERE s.status = 'SETTLED' AND s.is_deleted = 0 AND s.play_date >= ? AND s.play_date <= ?`,
        startDate, endDate,
        startDate, endDate,
        startDate, endDate
      ),
      db.all(
        `SELECT
           m.id,
           m.name,
           m.avatar_color,
           m.gender,
           COALESCE((
             SELECT COUNT(DISTINCT a.session_id)
             FROM session_court_attendance a
             JOIN sessions s ON s.id = a.session_id
             WHERE a.member_id = m.id AND a.present = 1
               AND s.status = 'SETTLED' AND s.is_deleted = 0
               AND s.play_date >= ? AND s.play_date <= ?
           ), 0) AS sessions_played,
           COALESCE((
             SELECT SUM(a.guest_male_count + a.guest_female_count + a.guest_unspecified_count)
             FROM session_court_attendance a
             JOIN sessions s ON s.id = a.session_id
             WHERE a.member_id = m.id AND a.present = 1
               AND s.status = 'SETTLED' AND s.is_deleted = 0
               AND s.play_date >= ? AND s.play_date <= ?
           ), 0) AS guests_brought,
           COALESCE((
             SELECT SUM(sl.total_charge)
             FROM session_settlement_lines sl
             JOIN session_settlements st ON st.id = sl.settlement_id
             JOIN sessions s ON s.id = sl.session_id
             WHERE sl.member_id = m.id
               AND s.status = 'SETTLED' AND s.is_deleted = 0
               AND st.version = s.settlement_version
               AND s.play_date >= ? AND s.play_date <= ?
           ), 0) AS period_charge,
           COALESCE((
             SELECT SUM(
               CASE
                 WHEN l.entry_type = 'FUND_CONTRIBUTION' THEN l.amount
                 WHEN l.entry_type = 'REVERSAL' AND orig.entry_type = 'FUND_CONTRIBUTION' THEN -l.amount
                 ELSE 0
               END
             )
             FROM ledger_entries l
             LEFT JOIN ledger_entries orig ON orig.id = l.reversal_of_id
             WHERE l.member_id = m.id
               AND substr(l.occurred_at, 1, 10) >= ? AND substr(l.occurred_at, 1, 10) <= ?
           ), 0) AS period_contributed,
           COALESCE((
             SELECT SUM(l.member_balance_delta)
             FROM ledger_entries l
             WHERE l.member_id = m.id
           ), 0) AS current_balance
         FROM members m
         WHERE m.is_active = 1
         ORDER BY sessions_played DESC, period_charge DESC, m.name ASC`,
        startDate, endDate,
        startDate, endDate,
        startDate, endDate,
        startDate, endDate
      ),
    ]);

    const members = memberRows.map((m) => ({
      id: Number(m.id),
      name: m.name,
      avatar_color: m.avatar_color,
      gender: m.gender,
      sessionsPlayed: Number(m.sessions_played || 0),
      guestsBrought: Number(m.guests_brought || 0),
      periodCharge: Number(m.period_charge || 0),
      periodContributed: Number(m.period_contributed || 0),
      currentBalance: Number(m.current_balance || 0),
    }));

    const totalContributed = members.reduce((s, m) => s + m.periodContributed, 0);

    res.json({
      period,
      offset,
      label,
      startDate,
      endDate,
      totals: {
        sessionsCount: Number(sessionTotals?.sessions_count || 0),
        totalPlayers: Number(sessionTotals?.total_players || 0),
        totalExpense: Number(sessionTotals?.total_expense || 0),
        totalContributed,
      },
      members,
    });
  });

  // Auto-generated Wrapped Summary cards (week, month, 6m, 12m)
  router.get('/stats/wrapped-summaries', async (req, res) => {
    const memberIdNum = Number(req.query.memberId);
    const memberId = Number.isInteger(memberIdNum) && memberIdNum > 0 ? memberIdNum : null;

    const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const pad2 = (n) => String(n).padStart(2, '0');
    const toISO = (d) => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
    const fmtDM = (d) => `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`;

    const year = vnNow.getUTCFullYear();
    const month = vnNow.getUTCMonth(); // 0-indexed

    const getWeekRange = (offsetWeeks) => {
      const day = vnNow.getUTCDay();
      const diffToMon = day === 0 ? -6 : 1 - day;
      const mon = new Date(Date.UTC(year, month, vnNow.getUTCDate() + diffToMon + offsetWeeks * 7));
      const sun = new Date(Date.UTC(mon.getUTCFullYear(), mon.getUTCMonth(), mon.getUTCDate() + 6));
      return {
        key: `week:${toISO(mon)}`,
        startDate: toISO(mon),
        endDate: toISO(sun),
        label: `Tuần ${fmtDM(mon)} – ${fmtDM(sun)}`,
      };
    };

    const getMonthRange = (offsetMonths) => {
      const first = new Date(Date.UTC(year, month + offsetMonths, 1));
      const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
      const m = first.getUTCMonth() + 1;
      const y = first.getUTCFullYear();
      return {
        key: `month:${y}-${pad2(m)}`,
        startDate: toISO(first),
        endDate: toISO(last),
        label: `Tháng ${m}/${y}`,
      };
    };

    const getHalfYearRange = (offsetHalf) => {
      const curHalf = month < 6 ? 0 : 1;
      const totalHalf = year * 2 + curHalf + offsetHalf;
      const y = Math.floor(totalHalf / 2);
      const h = totalHalf % 2;
      const startMonth = h === 0 ? 0 : 6;
      const endMonth = h === 0 ? 5 : 11;
      const first = new Date(Date.UTC(y, startMonth, 1));
      const last = new Date(Date.UTC(y, endMonth + 1, 0));
      return {
        key: `6m:${y}-H${h + 1}`,
        startDate: toISO(first),
        endDate: toISO(last),
        label: h === 0 ? `6 tháng đầu năm ${y}` : `6 tháng cuối năm ${y}`,
      };
    };

    const getYearRange = (offsetYears) => {
      const y = year + offsetYears;
      return {
        key: `12m:${y}`,
        startDate: `${y}-01-01`,
        endDate: `${y}-12-31`,
        label: `Năm ${y}`,
      };
    };

    const computePeriodCard = async (period, badge, range) => {
      const { key, startDate, endDate, label } = range;
      const [sessionTotals, contribRow, topAttendRows, topContribRows, clubRow] = await Promise.all([
        db.get(
          `SELECT
             COUNT(DISTINCT s.id) AS sessions_count,
             COALESCE((
               SELECT SUM(1 + a.guest_male_count + a.guest_female_count + a.guest_unspecified_count)
               FROM session_court_attendance a
               JOIN sessions ss ON ss.id = a.session_id
               WHERE a.present = 1 AND ss.is_deleted = 0 AND ss.status = 'SETTLED'
                 AND ss.play_date >= ? AND ss.play_date <= ?
             ), 0) AS total_players,
             COALESCE((
               SELECT SUM(e.amount)
               FROM session_expenses e
               JOIN sessions ss ON ss.id = e.session_id
               WHERE ss.is_deleted = 0 AND ss.status = 'SETTLED'
                 AND ss.play_date >= ? AND ss.play_date <= ?
             ), 0) AS total_expense
           FROM sessions s
           WHERE s.is_deleted = 0 AND s.status = 'SETTLED'
             AND s.play_date >= ? AND s.play_date <= ?`,
          startDate, endDate,
          startDate, endDate,
          startDate, endDate
        ),
        db.get(
          `SELECT COALESCE(SUM(
             CASE
               WHEN l.entry_type = 'FUND_CONTRIBUTION' THEN l.amount
               WHEN l.entry_type = 'REVERSAL' AND orig.entry_type = 'FUND_CONTRIBUTION' THEN -l.amount
               ELSE 0
             END
           ), 0) AS total_contributed
           FROM ledger_entries l
           LEFT JOIN ledger_entries orig ON orig.id = l.reversal_of_id
           WHERE substr(l.occurred_at, 1, 10) >= ? AND substr(l.occurred_at, 1, 10) <= ?`,
          startDate, endDate
        ),
        db.all(
          `SELECT m.id, m.name, m.avatar_color,
                  COUNT(DISTINCT a.session_id) AS sessions_played,
                  COALESCE(SUM(a.guest_male_count + a.guest_female_count + a.guest_unspecified_count), 0) AS guests_brought
           FROM session_court_attendance a
           JOIN sessions s ON s.id = a.session_id
           JOIN members m ON m.id = a.member_id
           WHERE a.present = 1 AND m.is_active = 1
             AND s.is_deleted = 0 AND s.status = 'SETTLED'
             AND s.play_date >= ? AND s.play_date <= ?
           GROUP BY m.id
           ORDER BY sessions_played DESC, guests_brought DESC, m.name ASC
           LIMIT 3`,
          startDate, endDate
        ),
        db.all(
          `SELECT m.id, m.name, m.avatar_color,
                  SUM(
                    CASE
                      WHEN l.entry_type = 'FUND_CONTRIBUTION' THEN l.amount
                      WHEN l.entry_type = 'REVERSAL' AND orig.entry_type = 'FUND_CONTRIBUTION' THEN -l.amount
                      ELSE 0
                    END
                  ) AS total_contributed
           FROM ledger_entries l
           LEFT JOIN ledger_entries orig ON orig.id = l.reversal_of_id
           JOIN members m ON m.id = l.member_id
           WHERE m.is_active = 1
             AND substr(l.occurred_at, 1, 10) >= ? AND substr(l.occurred_at, 1, 10) <= ?
           GROUP BY m.id
           HAVING total_contributed > 0
           ORDER BY total_contributed DESC, m.name ASC
           LIMIT 1`,
          startDate, endDate
        ),
        db.get(`SELECT value_json FROM app_settings WHERE key = 'club_info'`),
      ]);

      const sessionsCount = Number(sessionTotals?.sessions_count || 0);
      const totalPlayers = Number(sessionTotals?.total_players || 0);
      const totalExpense = Number(sessionTotals?.total_expense || 0);
      const totalContributed = Number(contribRow?.total_contributed || 0);

      if (sessionsCount === 0 && totalContributed === 0) {
        return [];
      }

      let personal = null;
      if (memberId) {
        const [pRow, pContrib, pBuddyRow, pAllAttend] = await Promise.all([
          db.get(
            `SELECT m.name, m.avatar_color,
                    COALESCE(COUNT(DISTINCT CASE WHEN a.present = 1 AND s.is_deleted = 0 AND s.status = 'SETTLED'
                      AND s.play_date >= ? AND s.play_date <= ? THEN s.id END), 0) AS sessions_played,
                    COALESCE(SUM(CASE WHEN a.present = 1 AND s.is_deleted = 0 AND s.status = 'SETTLED'
                      AND s.play_date >= ? AND s.play_date <= ?
                      THEN a.guest_male_count + a.guest_female_count + a.guest_unspecified_count ELSE 0 END), 0) AS guests_brought
             FROM members m
             LEFT JOIN session_court_attendance a ON a.member_id = m.id
             LEFT JOIN sessions s ON s.id = a.session_id
             WHERE m.id = ?
             GROUP BY m.id`,
            startDate, endDate, startDate, endDate, memberId
          ),
          db.get(
            `SELECT COALESCE(SUM(
               CASE
                 WHEN l.entry_type = 'FUND_CONTRIBUTION' THEN l.amount
                 WHEN l.entry_type = 'REVERSAL' AND orig.entry_type = 'FUND_CONTRIBUTION' THEN -l.amount
                 ELSE 0
               END
             ), 0) AS total_contributed
             FROM ledger_entries l
             LEFT JOIN ledger_entries orig ON orig.id = l.reversal_of_id
             WHERE l.member_id = ?
               AND substr(l.occurred_at, 1, 10) >= ? AND substr(l.occurred_at, 1, 10) <= ?`,
            memberId, startDate, endDate
          ),
          db.get(
            `SELECT m.id, m.name, m.avatar_color, COUNT(DISTINCT a2.session_id) AS shared_sessions
             FROM session_court_attendance a1
             JOIN session_court_attendance a2 ON a2.session_id = a1.session_id AND a2.present = 1 AND a2.member_id != ?
             JOIN sessions s ON s.id = a1.session_id
             JOIN members m ON m.id = a2.member_id
             WHERE a1.member_id = ? AND a1.present = 1 AND m.is_active = 1
               AND s.is_deleted = 0 AND s.status = 'SETTLED'
               AND s.play_date >= ? AND s.play_date <= ?
             GROUP BY m.id
             ORDER BY shared_sessions DESC, m.name ASC
             LIMIT 1`,
            memberId, memberId, startDate, endDate
          ),
          db.all(
            `SELECT m.id, COUNT(DISTINCT a.session_id) AS cnt
             FROM session_court_attendance a
             JOIN sessions s ON s.id = a.session_id
             JOIN members m ON m.id = a.member_id
             WHERE a.present = 1 AND m.is_active = 1
               AND s.is_deleted = 0 AND s.status = 'SETTLED'
               AND s.play_date >= ? AND s.play_date <= ?
             GROUP BY m.id
             ORDER BY cnt DESC, m.name ASC`,
            startDate, endDate
          ),
        ]);
        if (pRow) {
          const rankIdx = pAllAttend.findIndex((r) => Number(r.id) === memberId);
          personal = {
            name: pRow.name,
            avatar_color: pRow.avatar_color || '#2563eb',
            sessionsPlayed: Number(pRow.sessions_played || 0),
            guestsBrought: Number(pRow.guests_brought || 0),
            periodContributed: Number(pContrib?.total_contributed || 0),
            attendanceRank: rankIdx >= 0 ? rankIdx + 1 : null,
            topBuddy: pBuddyRow
              ? {
                  name: pBuddyRow.name,
                  avatar_color: pBuddyRow.avatar_color,
                  sharedSessions: Number(pBuddyRow.shared_sessions || 0),
                }
              : null,
          };
        }
      }

      // Check distinct active months inside this period for 6m / 12m eligibility
      const distinctMonthsRow = await db.get(
        `SELECT COUNT(DISTINCT substr(play_date, 1, 7)) AS active_months
         FROM sessions
         WHERE is_deleted = 0 AND status = 'SETTLED'
           AND play_date >= ? AND play_date <= ?`,
        startDate, endDate
      );
      const activeMonths = Number(distinctMonthsRow?.active_months || 0);

      if (period === '6m' && activeMonths < 4) return [];
      if (period === '12m' && activeMonths < 8) return [];

      let clubName = 'Đập hụt';
      if (clubRow?.value_json) {
        try {
          const parsed = JSON.parse(clubRow.value_json);
          if (parsed?.name) clubName = parsed.name;
        } catch {}
      }

      const groupCard = {
        key: `group:${key}`,
        scope: 'group',
        period,
        badge: `${badge} · CẢ NHÓM`,
        label,
        startDate,
        endDate,
        clubName,
        totals: {
          sessionsCount,
          totalPlayers,
          totalExpense,
          totalContributed,
        },
        topAttendance: topAttendRows.map((r) => ({
          id: Number(r.id),
          name: r.name,
          avatar_color: r.avatar_color,
          sessionsPlayed: Number(r.sessions_played || 0),
          guestsBrought: Number(r.guests_brought || 0),
        })),
        topContributor: topContribRows?.[0]
          ? {
              id: Number(topContribRows[0].id),
              name: topContribRows[0].name,
              avatar_color: topContribRows[0].avatar_color,
              totalContributed: Number(topContribRows[0].total_contributed || 0),
            }
          : null,
        personal: null,
      };

      const out = [groupCard];

      if (personal && (personal.sessionsPlayed > 0 || personal.periodContributed > 0)) {
        out.push({
          key: `personal:${key}:${memberId}`,
          scope: 'personal',
          period,
          badge: `${badge} · CÁ NHÂN`,
          label,
          startDate,
          endDate,
          clubName,
          totals: {
            sessionsCount,
            totalPlayers,
            totalExpense,
            totalContributed,
          },
          topAttendance: [],
          topContributor: null,
          personal,
        });
      }

      return out;
    };

    // Strict time milestones: ONLY evaluate COMPLETED periods (offset = -1).
    // A brand-new club won't be flooded with 4 cards immediately.
    const results = await Promise.all([
      computePeriodCard('week', 'TÓM TẮT TUẦN', getWeekRange(-1)),
      computePeriodCard('month', 'TÓM TẮT THÁNG', getMonthRange(-1)),
      computePeriodCard('6m', 'NHÌN LẠI 6 THÁNG', getHalfYearRange(-1)),
      computePeriodCard('12m', 'TỔNG KẾT 12 THÁNG', getYearRange(-1)),
    ]);

    const cards = results.flat();
    res.json({ cards });
  });

  const ALLOWED_ACTIVITY_ACTIONS = new Set([
    'app_open',
    'identity_set',
    'view_tab',
    'view_session',
    'view_member',
    'view_bill',
    'save_bill',
    'view_qr',
    'report_payment',
    'view_recap',
    'claim_badge',
    'view_summary',
    'share_summary',
  ]);

  router.post('/analytics/event', async (req, res) => {
    try {
      const body = req.body || {};
      const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim().slice(0, 64) : '';
      const action = typeof body.action === 'string' ? body.action.trim().slice(0, 40) : '';
      if (!deviceId || !ALLOWED_ACTIVITY_ACTIONS.has(action)) {
        return res.status(400).json({ ok: false });
      }
      const memberIdNum = Number(body.memberId);
      const memberId = Number.isInteger(memberIdNum) && memberIdNum > 0 ? memberIdNum : null;
      const memberName = typeof body.memberName === 'string' ? body.memberName.trim().slice(0, 80) : null;
      const targetId = body.targetId !== undefined && body.targetId !== null
        ? String(body.targetId).trim().slice(0, 80)
        : null;
      let metaJson = null;
      if (body.meta && typeof body.meta === 'object') {
        const s = JSON.stringify(body.meta);
        if (s.length <= 500) metaJson = s;
      }

      await db.run(
        `INSERT INTO activity_logs (device_id, member_id, member_name, action, target_id, meta_json)
         VALUES (?, ?, ?, ?, ?, ?)`,
        deviceId,
        memberId,
        memberName,
        action,
        targetId,
        metaJson
      );
      return res.json({ ok: true });
    } catch {
      return res.json({ ok: false });
    }
  });

  // Member reports "Tôi đã chuyển khoản" (creates PENDING report for Admin to approve)
  router.post('/payment-reports', async (req, res) => {
    try {
      const body = req.body || {};
      const memberId = Number(body.memberId);
      const amount = Math.round(Number(body.amount));
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : null;
      const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim().slice(0, 64) : null;

      if (!Number.isInteger(memberId) || memberId <= 0) {
        return res.status(400).json({ error: 'Thiếu thông tin thành viên.' });
      }
      if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) {
        return res.status(400).json({ error: 'Số tiền không hợp lệ.' });
      }

      const member = await db.get('SELECT id, name FROM members WHERE id = ?', memberId);
      if (!member) {
        return res.status(404).json({ error: 'Không tìm thấy thành viên.' });
      }

      const recentDup = await db.get(
        `SELECT id FROM payment_reports
         WHERE member_id = ? AND amount = ? AND status = 'PENDING'
           AND datetime(created_at) >= datetime('now', '-2 minutes')
         LIMIT 1`,
        memberId,
        amount
      );
      if (recentDup) {
        return res.json({ ok: true, id: recentDup.id, duplicate: true });
      }

      const r = await db.run(
        `INSERT INTO payment_reports (member_id, member_name, amount, note, device_id, status)
         VALUES (?, ?, ?, ?, ?, 'PENDING')`,
        memberId,
        member.name,
        amount,
        note,
        deviceId
      );

      return res.json({ ok: true, id: Number(r.lastInsertRowid) });
    } catch (err) {
      return res.status(500).json({ error: err?.message || 'Không gửi được báo chuyển khoản.' });
    }
  });

  // Personal "Nhìn lại tháng" recap + fun badges for a member
  router.get('/members/:id/recap', async (req, res) => {
    const memberId = Number(req.params.id);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      return res.status(400).json({ error: 'ID thành viên không hợp lệ.' });
    }

    const member = await db.get('SELECT id, name, avatar_color, is_active FROM members WHERE id = ?', memberId);
    if (!member) {
      return res.status(404).json({ error: 'Không tìm thấy thành viên.' });
    }

    const vnNow = new Date(Date.now() + 7 * 3600 * 1000);
    const year = vnNow.getUTCFullYear();
    const month = vnNow.getUTCMonth() + 1;
    const pad = (n) => String(n).padStart(2, '0');
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const startDate = `${year}-${pad(month)}-01`;
    const endDate = `${year}-${pad(month)}-${pad(lastDay)}`;
    const monthLabel = `Tháng ${month}/${year}`;

    const [activeRows, visitsRow, pendingReportRow, sessionHistoryRows, monthBuddyRows, allBuddyRows] = await Promise.all([
      db.all(
        `SELECT
           m.id,
           COALESCE((
             SELECT COUNT(DISTINCT s.id)
             FROM session_court_attendance a
             JOIN sessions s ON s.id = a.session_id
             WHERE a.member_id = m.id AND a.present = 1
               AND s.is_deleted = 0 AND s.status = 'SETTLED'
               AND s.play_date >= ? AND s.play_date <= ?
           ), 0) AS sessions_played,
           COALESCE((
             SELECT SUM(a.guest_male_count + a.guest_female_count + a.guest_unspecified_count)
             FROM session_court_attendance a
             JOIN sessions s ON s.id = a.session_id
             WHERE a.member_id = m.id AND a.present = 1
               AND s.is_deleted = 0 AND s.status = 'SETTLED'
               AND s.play_date >= ? AND s.play_date <= ?
           ), 0) AS guests_brought,
           COALESCE((
             SELECT SUM(
               CASE
                 WHEN l.entry_type = 'FUND_CONTRIBUTION' THEN l.amount
                 WHEN l.entry_type = 'REVERSAL' AND orig.entry_type = 'FUND_CONTRIBUTION' THEN -l.amount
                 ELSE 0
               END
             )
             FROM ledger_entries l
             LEFT JOIN ledger_entries orig ON orig.id = l.reversal_of_id
             WHERE l.member_id = m.id
               AND substr(l.occurred_at, 1, 10) >= ? AND substr(l.occurred_at, 1, 10) <= ?
           ), 0) AS period_contributed,
           COALESCE((
             SELECT SUM(l.member_balance_delta)
             FROM ledger_entries l
             WHERE l.member_id = m.id
           ), 0) AS current_balance
         FROM members m
         WHERE m.is_active = 1`,
        startDate, endDate,
        startDate, endDate,
        startDate, endDate
      ),
      db.get(
        `SELECT COUNT(*) AS visits
         FROM activity_logs
         WHERE member_id = ? AND action = 'app_open'
           AND datetime(created_at) >= datetime('now', '-30 days')`,
        memberId
      ),
      db.get(
        `SELECT COUNT(*) AS cnt FROM payment_reports
         WHERE member_id = ? AND status = 'PENDING'`,
        memberId
      ),
      db.all(
        `SELECT
           s.id,
           CASE WHEN EXISTS (
             SELECT 1 FROM session_court_attendance a
             WHERE a.session_id = s.id AND a.member_id = ? AND a.present = 1
           ) THEN 1 ELSE 0 END AS attended
         FROM sessions s
         WHERE s.is_deleted = 0 AND s.status = 'SETTLED'
         ORDER BY s.play_date DESC, s.id DESC`,
        memberId
      ),
      db.all(
        `SELECT
           m.id, m.name, m.avatar_color,
           COUNT(DISTINCT a2.session_id) AS shared_sessions,
           COALESCE((
             SELECT COUNT(DISTINCT f1.session_id)
             FROM session_food_attendance f1
             JOIN session_food_attendance f2 ON f2.session_id = f1.session_id
             JOIN sessions sf ON sf.id = f1.session_id
             WHERE f1.member_id = ? AND f1.present = 1
               AND f2.member_id = m.id AND f2.present = 1
               AND sf.is_deleted = 0 AND sf.status = 'SETTLED'
               AND sf.play_date >= ? AND sf.play_date <= ?
           ), 0) AS shared_food
         FROM session_court_attendance a1
         JOIN session_court_attendance a2 ON a2.session_id = a1.session_id AND a2.present = 1 AND a2.member_id != ?
         JOIN sessions s ON s.id = a1.session_id
         JOIN members m ON m.id = a2.member_id
         WHERE a1.member_id = ? AND a1.present = 1
           AND s.is_deleted = 0 AND s.status = 'SETTLED'
           AND s.play_date >= ? AND s.play_date <= ?
           AND m.is_active = 1
         GROUP BY m.id
         ORDER BY shared_sessions DESC, shared_food DESC, m.name ASC
         LIMIT 1`,
        memberId, startDate, endDate,
        memberId, memberId, startDate, endDate
      ),
      db.all(
        `SELECT
           m.id, m.name, m.avatar_color,
           COUNT(DISTINCT a2.session_id) AS shared_sessions,
           COALESCE((
             SELECT COUNT(DISTINCT f1.session_id)
             FROM session_food_attendance f1
             JOIN session_food_attendance f2 ON f2.session_id = f1.session_id
             JOIN sessions sf ON sf.id = f1.session_id
             WHERE f1.member_id = ? AND f1.present = 1
               AND f2.member_id = m.id AND f2.present = 1
               AND sf.is_deleted = 0 AND sf.status = 'SETTLED'
           ), 0) AS shared_food
         FROM session_court_attendance a1
         JOIN session_court_attendance a2 ON a2.session_id = a1.session_id AND a2.present = 1 AND a2.member_id != ?
         JOIN sessions s ON s.id = a1.session_id
         JOIN members m ON m.id = a2.member_id
         WHERE a1.member_id = ? AND a1.present = 1
           AND s.is_deleted = 0 AND s.status = 'SETTLED'
           AND m.is_active = 1
         GROUP BY m.id
         ORDER BY shared_sessions DESC, shared_food DESC, m.name ASC
         LIMIT 1`,
        memberId, memberId, memberId
      ),
    ]);

    // Calculate current & best attendance streak across settled sessions (min 2 consecutive to count as a streak)
    let rawCurrentStreak = 0;
    for (const row of sessionHistoryRows) {
      if (Number(row.attended) === 1) rawCurrentStreak++;
      else break;
    }
    let rawBestStreak = 0;
    let running = 0;
    for (const row of sessionHistoryRows) {
      if (Number(row.attended) === 1) {
        running++;
        if (running > rawBestStreak) rawBestStreak = running;
      } else {
        running = 0;
      }
    }
    const currentStreak = rawCurrentStreak >= 2 ? rawCurrentStreak : 0;
    const bestStreak = rawBestStreak >= 2 ? rawBestStreak : 0;

    const monthBuddy = monthBuddyRows?.[0];
    const allBuddy = allBuddyRows?.[0];
    const chosenBuddy = monthBuddy || allBuddy || null;
    const topBuddy = chosenBuddy
      ? {
          id: Number(chosenBuddy.id),
          name: chosenBuddy.name,
          avatar_color: chosenBuddy.avatar_color,
          sharedSessions: Number(chosenBuddy.shared_sessions || 0),
          sharedFood: Number(chosenBuddy.shared_food || 0),
          scope: monthBuddy ? 'month' : 'all',
        }
      : null;

    const normalized = activeRows.map((r) => ({
      id: Number(r.id),
      sessionsPlayed: Number(r.sessions_played || 0),
      guestsBrought: Number(r.guests_brought || 0),
      periodContributed: Number(r.period_contributed || 0),
      currentBalance: Number(r.current_balance || 0),
    }));

    const mine = normalized.find((r) => r.id === memberId) || {
      id: memberId,
      sessionsPlayed: 0,
      guestsBrought: 0,
      periodContributed: 0,
      currentBalance: 0,
    };

    const byAttendance = [...normalized].sort((a, b) => b.sessionsPlayed - a.sessionsPlayed);
    const byContrib = [...normalized].sort((a, b) => b.periodContributed - a.periodContributed);
    const attendanceRank =
      mine.sessionsPlayed > 0 ? byAttendance.findIndex((r) => r.id === memberId) + 1 : null;
    const contribRank =
      mine.periodContributed > 0 ? byContrib.findIndex((r) => r.id === memberId) + 1 : null;
    const visitsLast30d = Number(visitsRow?.visits || 0);

    const badges = [];
    if (contribRank && contribRank <= 3) {
      badges.push({
        id: 'top_spender',
        label: contribRank === 1 ? 'Top 1 đại gia' : `Top ${contribRank} đại gia`,
        tone: 'warning',
        desc: `Đóng quỹ nhiều thứ ${contribRank} tháng này`,
      });
    }
    if (attendanceRank && attendanceRank <= 3) {
      badges.push({
        id: 'hardworking',
        label: attendanceRank === 1 ? 'Top 1 chuyên cần' : `Chăm ra sân #${attendanceRank}`,
        tone: 'positive',
        desc: `Đã đánh ${mine.sessionsPlayed} buổi trong ${monthLabel}`,
      });
    }
    if (mine.guestsBrought > 0) {
      badges.push({
        id: 'guest_host',
        label: 'Đầu tàu dẫn khách',
        tone: 'primary',
        desc: `Đã dẫn ${mine.guestsBrought} khách giao lưu`,
      });
    }
    if (mine.currentBalance > 0) {
      badges.push({
        id: 'positive_balance',
        label: 'Số dư xanh',
        tone: 'positive',
        desc: 'Đang dư tiền quỹ, luôn sẵn sàng ra sân',
      });
    }
    if (visitsLast30d >= 5) {
      badges.push({
        id: 'active_viewer',
        label: 'Hay vào soi quỹ',
        tone: 'primary',
        desc: `Đã mở web ${visitsLast30d} lần trong 30 ngày`,
      });
    }

    const badgeCatalog = [
      {
        id: 'top_spender',
        title: 'Top đại gia',
        howTo: 'Nằm trong Top 3 thành viên đóng quỹ nhiều nhất tháng.',
        tone: 'warning',
        unlocked: Boolean(contribRank && contribRank <= 3),
        progress: contribRank
          ? `Hiện tại: Hạng #${contribRank} đóng quỹ`
          : 'Đóng quỹ tháng này để lên bảng xếp hạng.',
      },
      {
        id: 'hardworking',
        title: 'Chăm ra sân',
        howTo: 'Nằm trong Top 3 thành viên đánh nhiều buổi nhất tháng.',
        tone: 'positive',
        unlocked: Boolean(attendanceRank && attendanceRank <= 3),
        progress: attendanceRank
          ? `Hiện tại: Hạng #${attendanceRank} (${mine.sessionsPlayed} buổi)`
          : 'Ra sân buổi đầu tiên để bắt đầu tính hạng.',
      },
      {
        id: 'guest_host',
        title: 'Đầu tàu dẫn khách',
        howTo: 'Dẫn ít nhất 1 khách giao lưu trong buổi đánh đã chốt của tháng.',
        tone: 'primary',
        unlocked: mine.guestsBrought > 0,
        progress:
          mine.guestsBrought > 0
            ? `Đã dẫn ${mine.guestsBrought} khách tháng này`
            : 'Rủ thêm 1 người bạn ra sân là mở khoá ngay!',
      },
      {
        id: 'positive_balance',
        title: 'Số dư xanh',
        howTo: 'Giữ số dư quỹ cá nhân dương (> 0đ).',
        tone: 'positive',
        unlocked: mine.currentBalance > 0,
        progress:
          mine.currentBalance > 0
            ? 'Đang giữ phong độ số dư dương'
            : 'Đóng dư một chút để không phải lo mỗi buổi.',
      },
      {
        id: 'active_viewer',
        title: 'Hay vào soi quỹ',
        howTo: 'Mở web ít nhất 5 lần trong vòng 30 ngày gần nhất.',
        tone: 'primary',
        unlocked: visitsLast30d >= 5,
        progress:
          visitsLast30d >= 5
            ? `Đã mở web ${visitsLast30d} lần / 30 ngày`
            : `Còn thiếu ${Math.max(0, 5 - visitsLast30d)} lượt mở web nữa thôi!`,
      },
    ];

    res.json({
      memberId,
      name: member.name,
      avatar_color: member.avatar_color,
      monthLabel,
      sessionsPlayed: mine.sessionsPlayed,
      attendanceRank,
      contribRank,
      totalActiveMembers: normalized.length,
      guestsBrought: mine.guestsBrought,
      periodContributed: mine.periodContributed,
      currentBalance: mine.currentBalance,
      visitsLast30d,
      pendingReportCount: Number(pendingReportRow?.cnt || 0),
      currentStreak,
      bestStreak,
      topBuddy,
      badges,
      badgeCatalog,
    });
  });

  return router;
}
