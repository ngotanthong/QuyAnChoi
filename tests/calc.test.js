import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { allocateByWeights, calculateSessionSettlement } from '../server/calc.js';
import { createDatabase, runIntegrityCheck } from '../server/db.js';
import {
  adjustSettledSessionAtomic,
  checkSessionDeletable,
  deleteSessionAtomic,
  generateSessionCode,
  getFundSummary,
  getMemberBalance,
  insertLedgerEntry,
  settleSessionAtomic,
} from '../server/ledger.js';

async function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcl-test-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const db = await createDatabase(dbPath);
  return {
    db,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('allocateByWeights handles exact zero-leakage rounding', () => {
  const res = allocateByWeights(100000, [
    { memberId: 1, weight: 1 },
    { memberId: 2, weight: 1 },
    { memberId: 3, weight: 1 },
  ]);
  const sum = res.reduce((s, r) => s + r.amount, 0);
  assert.equal(sum, 100000);
  assert.deepEqual(res.map((r) => r.amount), [33334, 33333, 33333]);
});

test('Nam x2 applies ONLY to shuttle cost, court splits equally, guests charged to host', () => {
  const members = [
    { id: 1, name: 'An', gender: 'MALE' },
    { id: 2, name: 'Binh', gender: 'FEMALE' },
  ];
  const preview = calculateSessionSettlement({
    session: { id: 1, shuttle_male_x2: 1 },
    members,
    courtAttendance: [
      { member_id: 1, present: 1, guest_male_count: 0, guest_female_count: 1, guest_unspecified_count: 0 },
      { member_id: 2, present: 1, guest_male_count: 0, guest_female_count: 0, guest_unspecified_count: 0 },
    ],
    foodAttendance: [],
    expenses: [
      { id: 1, category: 'COURT', title: 'Sân', amount: 300000, payer_type: 'FUND', payer_member_id: null, allocation_rule: 'EQUAL_PLAYERS' },
      { id: 2, category: 'SHUTTLE', title: 'Cầu', amount: 160000, payer_type: 'MEMBER', payer_member_id: 1, allocation_rule: 'SHUTTLE_RULE' },
    ],
    drinkItems: [],
  });

  assert.equal(preview.canSettle, true);
  assert.equal(preview.errors.length, 0);

  const an = preview.lines.find((l) => l.memberId === 1);
  const binh = preview.lines.find((l) => l.memberId === 2);
  assert.equal(an.courtShare, 200000);
  assert.equal(binh.courtShare, 100000);
  assert.equal(an.shuttleShare, 120000);
  assert.equal(binh.shuttleShare, 40000);
  assert.equal(an.totalCharge, 320000);
  assert.equal(an.advanceAmount, 160000);
  assert.equal(an.netDelta, -160000);
  assert.equal(binh.totalCharge, 140000);
  assert.equal(binh.netDelta, -140000);
});

test('Nam x2 blocks settlement when a guest has unspecified gender', () => {
  const preview = calculateSessionSettlement({
    session: { id: 1, shuttle_male_x2: 1 },
    members: [{ id: 1, name: 'An', gender: 'MALE' }],
    courtAttendance: [
      { member_id: 1, present: 1, guest_male_count: 0, guest_female_count: 0, guest_unspecified_count: 1 },
    ],
    foodAttendance: [],
    expenses: [
      { id: 1, category: 'SHUTTLE', title: 'Cầu', amount: 100000, payer_type: 'FUND', payer_member_id: null, allocation_rule: 'SHUTTLE_RULE' },
    ],
    drinkItems: [],
  });

  assert.equal(preview.canSettle, false);
  assert.ok(preview.errors.some((e) => e.includes('chưa phân loại giới tính')));
});

test('Food list is independent from court list and drink items enforce exact snapshot matching', () => {
  const members = [
    { id: 1, name: 'An', gender: 'MALE' },
    { id: 2, name: 'Binh', gender: 'FEMALE' },
    { id: 3, name: 'Chi', gender: 'FEMALE' },
  ];
  const preview = calculateSessionSettlement({
    session: { id: 1, shuttle_male_x2: 0 },
    members,
    courtAttendance: [{ member_id: 1, present: 1, guest_male_count: 0, guest_female_count: 0, guest_unspecified_count: 0 }],
    foodAttendance: [
      { member_id: 2, present: 1, guest_count: 0 },
      { member_id: 3, present: 1, guest_count: 1 },
    ],
    expenses: [
      { id: 1, category: 'COURT', title: 'Sân', amount: 200000, payer_type: 'FUND', payer_member_id: null, allocation_rule: 'EQUAL_PLAYERS' },
      { id: 2, category: 'FOOD', title: 'Lẩu', amount: 300000, payer_type: 'FUND', payer_member_id: null, allocation_rule: 'EQUAL_FOOD' },
      { id: 3, category: 'DRINK', title: 'Nước', amount: 45000, payer_type: 'FUND', payer_member_id: null, allocation_rule: 'DRINK_BY_ITEM' },
    ],
    drinkItems: [
      { id: 1, expense_id: 3, member_id: 1, drink_name: 'Revive', quantity: 3, unit_price: 15000, amount: 45000 },
    ],
  });

  assert.equal(preview.canSettle, true);
  assert.equal(preview.lines.find((l) => l.memberId === 1).courtShare, 200000);
  assert.equal(preview.lines.find((l) => l.memberId === 1).foodShare, 0);
  assert.equal(preview.lines.find((l) => l.memberId === 1).drinkShare, 45000);
  assert.equal(preview.lines.find((l) => l.memberId === 2).courtShare, 0);
  assert.equal(preview.lines.find((l) => l.memberId === 2).foodShare, 100000);
  assert.equal(preview.lines.find((l) => l.memberId === 3).foodShare, 200000);
});

test('Full SQLite ledger lifecycle: advance vs cash, settle, adjust, refund, immutability triggers & accounting invariant', async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    const anId = (await db.run(`INSERT INTO members (name, gender) VALUES ('An', 'MALE')`)).lastInsertRowid;
    const binhId = (await db.run(`INSERT INTO members (name, gender) VALUES ('Binh', 'FEMALE')`)).lastInsertRowid;

    const c1 = await insertLedgerEntry(db, {
      entryType: 'FUND_CONTRIBUTION',
      memberId: anId,
      amount: 500000,
      fundCashDelta: 500000,
      memberBalanceDelta: 500000,
      paymentMethod: 'TRANSFER',
      description: 'An đóng quỹ',
      idempotencyKey: 'contrib-an-1',
      createdBy: 'admin',
    });
    assert.equal(c1.duplicate, false);

    const c1Dup = await insertLedgerEntry(db, {
      entryType: 'FUND_CONTRIBUTION',
      memberId: anId,
      amount: 500000,
      fundCashDelta: 500000,
      memberBalanceDelta: 500000,
      paymentMethod: 'TRANSFER',
      description: 'An đóng quỹ',
      idempotencyKey: 'contrib-an-1',
      createdBy: 'admin',
    });
    assert.equal(c1Dup.duplicate, true);
    assert.equal((await getFundSummary(db)).fundCashBalance, 500000);

    const sId = (await db.run(`
      INSERT INTO sessions (code, title, play_date, shuttle_male_x2)
      VALUES ('B01', 'Buổi test', '2026-12-19', 1)
    `)).lastInsertRowid;
    await db.run(`INSERT INTO session_court_attendance (session_id, member_id, present) VALUES (?, ?, 1)`, sId, anId);
    await db.run(`INSERT INTO session_court_attendance (session_id, member_id, present) VALUES (?, ?, 1)`, sId, binhId);
    await db.run(
      `INSERT INTO session_expenses (session_id, category, title, amount, payer_type, payer_member_id, allocation_rule)
       VALUES (?, 'COURT', 'Tiền sân', 200000, 'MEMBER', ?, 'EQUAL_PLAYERS')`,
      sId,
      binhId
    );
    await db.run(
      `INSERT INTO session_expenses (session_id, category, title, amount, payer_type, payer_member_id, allocation_rule)
       VALUES (?, 'SHUTTLE', 'Tiền cầu', 90000, 'FUND', NULL, 'SHUTTLE_RULE')`,
      sId
    );

    await settleSessionAtomic(db, { sessionId: sId, actor: 'admin' });

    assert.equal((await getFundSummary(db)).fundCashBalance, 410000);
    assert.equal(await getMemberBalance(db, anId), 340000);
    assert.equal(await getMemberBalance(db, binhId), 70000);

    await assert.rejects(() => settleSessionAtomic(db, { sessionId: sId, actor: 'admin' }), /đã được chốt/);

    const expRows = await db.all('SELECT * FROM session_expenses WHERE session_id = ?', sId);
    await adjustSettledSessionAtomic(db, {
      sessionId: sId,
      reason: 'Nhập nhầm tiền cầu',
      updates: {
        expenses: expRows.map((e) => ({
          id: e.id,
          category: e.category,
          title: e.title,
          amount: e.category === 'SHUTTLE' ? 120000 : e.amount,
          payer_type: e.payer_type,
          payer_member_id: e.payer_member_id,
          allocation_rule: e.allocation_rule,
        })),
      },
      actor: 'admin',
    });

    assert.equal((await getFundSummary(db)).fundCashBalance, 380000);
    assert.equal(await getMemberBalance(db, anId), 320000);
    assert.equal(await getMemberBalance(db, binhId), 60000);

    await insertLedgerEntry(db, {
      entryType: 'MEMBER_REFUND',
      memberId: binhId,
      amount: 60000,
      fundCashDelta: -60000,
      memberBalanceDelta: -60000,
      paymentMethod: 'TRANSFER',
      description: 'Hoàn tiền cho Bình',
      createdBy: 'admin',
    });
    assert.equal((await getFundSummary(db)).fundCashBalance, 320000);
    assert.equal(await getMemberBalance(db, binhId), 0);

    await assert.rejects(() => db.run('DELETE FROM ledger_entries'), /immutable/);
    await assert.rejects(() => db.run('UPDATE ledger_entries SET amount = 0'), /immutable/);
    await assert.rejects(() => db.run('DELETE FROM audit_logs'), /immutable/);

    const report = await runIntegrityCheck(db);
    assert.equal(report.sqliteOk, true);
    assert.equal(report.foreignKeysOk, true);
    assert.equal(report.accountingOk, true);
  } finally {
    cleanup();
  }
});

test('Short codes and deleteSessionAtomic rules (allow before payment, block after payment)', async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    const anId = (await db.run(`INSERT INTO members (name, gender) VALUES ('An', 'MALE')`)).lastInsertRowid;
    const code = await generateSessionCode(db);
    assert.equal(code, 'B01');

    const sId = (await db.run(
      `INSERT INTO sessions (code, title, play_date, shuttle_male_x2)
       VALUES (?, 'Buổi xóa được', '2026-12-20', 0)`,
      code
    )).lastInsertRowid;
    await db.run(`INSERT INTO session_court_attendance (session_id, member_id, present) VALUES (?, ?, 1)`, sId, anId);
    await db.run(
      `INSERT INTO session_expenses (session_id, category, title, amount, payer_type, payer_member_id, allocation_rule)
       VALUES (?, 'COURT', 'Tiền sân', 100000, 'FUND', NULL, 'EQUAL_PLAYERS')`,
      sId
    );

    await settleSessionAtomic(db, { sessionId: sId, actor: 'admin' });
    assert.equal((await getFundSummary(db)).fundCashBalance, -100000);
    assert.equal(await getMemberBalance(db, anId), -100000);

    const firstEntry = await db.get('SELECT code FROM ledger_entries ORDER BY id ASC LIMIT 1');
    assert.equal(firstEntry.code, 'GD001');

    const sRow = await db.get('SELECT * FROM sessions WHERE id = ?', sId);
    assert.equal((await checkSessionDeletable(db, sRow)).canDelete, true);

    const delRes = await deleteSessionAtomic(db, { sessionId: sId, actor: 'admin', reason: 'Tạo nhầm' });
    assert.equal(delRes.mode, 'SOFT_DELETED');
    assert.equal(delRes.reversedCount, 2);
    assert.equal((await getFundSummary(db)).fundCashBalance, 0);
    assert.equal(await getMemberBalance(db, anId), 0);
    assert.equal((await getFundSummary(db)).counts.total_sessions, 0);
    assert.equal((await runIntegrityCheck(db)).accountingOk, true);

    const sId2 = (await db.run(`
      INSERT INTO sessions (code, title, play_date, shuttle_male_x2)
      VALUES ('B02', 'Buổi đã thu tiền', '2026-12-21', 0)
    `)).lastInsertRowid;
    await db.run(`INSERT INTO session_court_attendance (session_id, member_id, present) VALUES (?, ?, 1)`, sId2, anId);
    await db.run(
      `INSERT INTO session_expenses (session_id, category, title, amount, payer_type, payer_member_id, allocation_rule)
       VALUES (?, 'COURT', 'Tiền sân', 100000, 'FUND', NULL, 'EQUAL_PLAYERS')`,
      sId2
    );
    await settleSessionAtomic(db, { sessionId: sId2, actor: 'admin' });

    await insertLedgerEntry(db, {
      entryType: 'FUND_CONTRIBUTION',
      memberId: anId,
      amount: 100000,
      fundCashDelta: 100000,
      memberBalanceDelta: 100000,
      paymentMethod: 'TRANSFER',
      description: 'An đóng tiền',
      createdBy: 'admin',
    });

    await assert.rejects(() => deleteSessionAtomic(db, { sessionId: sId2, actor: 'admin' }), /không thể xóa/);
  } finally {
    cleanup();
  }
});
