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

function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcl-test-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const db = createDatabase(dbPath);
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
  // An brings 1 female guest; Binh brings 0 guests -> Total players = 3 (1M, 2F)
  // Court 300k -> An (2 people) = 200k, Binh (1 person) = 100k
  // Shuttle 160k with Nam x2 -> Weights: An = 2(M) + 1(F guest) = 3, Binh = 1(F) -> Total weight = 4
  // Shuttle shares -> An = 120k, Binh = 40k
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
    { id: 3, name: 'Chi', gender: 'FEMALE' }, // Only eats, does not play!
  ];
  const preview = calculateSessionSettlement({
    session: { id: 1, shuttle_male_x2: 0 },
    members,
    courtAttendance: [{ member_id: 1, present: 1, guest_male_count: 0, guest_female_count: 0, guest_unspecified_count: 0 }],
    foodAttendance: [
      { member_id: 2, present: 1, guest_count: 0 },
      { member_id: 3, present: 1, guest_count: 1 }, // Chi + 1 guest = 2 food shares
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

test('Full SQLite ledger lifecycle: advance vs cash, settle, adjust, refund, immutability triggers & accounting invariant', () => {
  const { db, cleanup } = makeTempDb();
  try {
    // Seed members
    const anId = Number(db.prepare(`INSERT INTO members (name, gender) VALUES ('An', 'MALE')`).run().lastInsertRowid);
    const binhId = Number(db.prepare(`INSERT INTO members (name, gender) VALUES ('Binh', 'FEMALE')`).run().lastInsertRowid);

    // 1. An contributes 500k to fund cash
    const c1 = insertLedgerEntry(db, {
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

    // Duplicate idempotency key does NOT create duplicate entry
    const c1Dup = insertLedgerEntry(db, {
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
    assert.equal(getFundSummary(db).fundCashBalance, 500000);

    // 2. Create DRAFT session where Binh advances 300k for court & shuttle
    const sId = Number(db.prepare(`
      INSERT INTO sessions (code, title, play_date, shuttle_male_x2)
      VALUES ('BD-TEST-01', 'Buổi test', '2026-12-19', 1)
    `).run().lastInsertRowid);
    db.prepare(`INSERT INTO session_court_attendance (session_id, member_id, present) VALUES (?, ?, 1)`).run(sId, anId);
    db.prepare(`INSERT INTO session_court_attendance (session_id, member_id, present) VALUES (?, ?, 1)`).run(sId, binhId);
    db.prepare(`
      INSERT INTO session_expenses (session_id, category, title, amount, payer_type, payer_member_id, allocation_rule)
      VALUES (?, 'COURT', 'Tiền sân', 200000, 'MEMBER', ?, 'EQUAL_PLAYERS')
    `).run(sId, binhId);
    db.prepare(`
      INSERT INTO session_expenses (session_id, category, title, amount, payer_type, payer_member_id, allocation_rule)
      VALUES (?, 'SHUTTLE', 'Tiền cầu', 90000, 'FUND', NULL, 'SHUTTLE_RULE')
    `).run(sId);

    // 3. Settle atomically
    settleSessionAtomic(db, { sessionId: sId, actor: 'admin' });

    // Fund cash: 500k (An contrib) - 90k (fund paid shuttle) = 410k
    // Binh's 200k advance did NOT reduce fund cash!
    assert.equal(getFundSummary(db).fundCashBalance, 410000);
    // An charge: 100k court + 60k shuttle (2/3 of 90k) = 160k -> balance = 500k - 160k = +340k
    assert.equal(getMemberBalance(db, anId), 340000);
    // Binh: +200k advance - (100k court + 30k shuttle) = +70k (fund owes Binh 70k, NOT auto-refunded!)
    assert.equal(getMemberBalance(db, binhId), 70000);

    // Re-settling must throw 409
    assert.throws(() => settleSessionAtomic(db, { sessionId: sId, actor: 'admin' }), /đã được chốt/);

    // 4. Adjust settled session: change shuttle from 90k -> 120k (delta +30k fund paid, An -20k, Binh -10k)
    const expRows = db.prepare('SELECT * FROM session_expenses WHERE session_id = ?').all(sId);
    adjustSettledSessionAtomic(db, {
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

    assert.equal(getFundSummary(db).fundCashBalance, 380000); // 410k - 30k
    assert.equal(getMemberBalance(db, anId), 320000); // 340k - 20k
    assert.equal(getMemberBalance(db, binhId), 60000); // 70k - 10k

    // 5. Explicit refund to Binh of 60k
    insertLedgerEntry(db, {
      entryType: 'MEMBER_REFUND',
      memberId: binhId,
      amount: 60000,
      fundCashDelta: -60000,
      memberBalanceDelta: -60000,
      paymentMethod: 'TRANSFER',
      description: 'Hoàn tiền cho Bình',
      createdBy: 'admin',
    });
    assert.equal(getFundSummary(db).fundCashBalance, 320000);
    assert.equal(getMemberBalance(db, binhId), 0);

    // 6. Immutability triggers block UPDATE/DELETE on ledger_entries and audit_logs
    assert.throws(() => db.prepare('DELETE FROM ledger_entries').run(), /immutable/);
    assert.throws(() => db.prepare('UPDATE ledger_entries SET amount = 0').run(), /immutable/);
    assert.throws(() => db.prepare('DELETE FROM audit_logs').run(), /immutable/);

    // 7. Full accounting & SQLite integrity check passes!
    const report = runIntegrityCheck(db);
    assert.equal(report.sqliteOk, true);
    assert.equal(report.foreignKeysOk, true);
    assert.equal(report.accountingOk, true);
  } finally {
    cleanup();
  }
});

test('Short codes and deleteSessionAtomic rules (allow before payment, block after payment)', () => {
  const { db, cleanup } = makeTempDb();
  try {
    const anId = Number(db.prepare(`INSERT INTO members (name, gender) VALUES ('An', 'MALE')`).run().lastInsertRowid);
    const code = generateSessionCode(db);
    assert.equal(code, 'B01');

    // Create & settle session
    const sId = Number(db.prepare(`
      INSERT INTO sessions (code, title, play_date, shuttle_male_x2)
      VALUES (?, 'Buổi xóa được', '2026-12-20', 0)
    `).run(code).lastInsertRowid);
    db.prepare(`INSERT INTO session_court_attendance (session_id, member_id, present) VALUES (?, ?, 1)`).run(sId, anId);
    db.prepare(`
      INSERT INTO session_expenses (session_id, category, title, amount, payer_type, payer_member_id, allocation_rule)
      VALUES (?, 'COURT', 'Tiền sân', 100000, 'FUND', NULL, 'EQUAL_PLAYERS')
    `).run(sId);

    settleSessionAtomic(db, { sessionId: sId, actor: 'admin' });
    assert.equal(getFundSummary(db).fundCashBalance, -100000);
    assert.equal(getMemberBalance(db, anId), -100000);

    // Ledger code is short
    const firstEntry = db.prepare('SELECT code FROM ledger_entries ORDER BY id ASC LIMIT 1').get();
    assert.equal(firstEntry.code, 'GD001');

    // No payment received yet -> deletable!
    const sRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sId);
    assert.equal(checkSessionDeletable(db, sRow).canDelete, true);

    const delRes = deleteSessionAtomic(db, { sessionId: sId, actor: 'admin', reason: 'Tạo nhầm' });
    assert.equal(delRes.mode, 'SOFT_DELETED');
    assert.equal(delRes.reversedCount, 2);
    assert.equal(getFundSummary(db).fundCashBalance, 0);
    assert.equal(getMemberBalance(db, anId), 0);
    assert.equal(getFundSummary(db).counts.total_sessions, 0);
    assert.equal(runIntegrityCheck(db).accountingOk, true);

    // Now test blocking deletion when a payment happens AFTER settling
    const sId2 = Number(db.prepare(`
      INSERT INTO sessions (code, title, play_date, shuttle_male_x2)
      VALUES ('B02', 'Buổi đã thu tiền', '2026-12-21', 0)
    `).run().lastInsertRowid);
    db.prepare(`INSERT INTO session_court_attendance (session_id, member_id, present) VALUES (?, ?, 1)`).run(sId2, anId);
    db.prepare(`
      INSERT INTO session_expenses (session_id, category, title, amount, payer_type, payer_member_id, allocation_rule)
      VALUES (?, 'COURT', 'Tiền sân', 100000, 'FUND', NULL, 'EQUAL_PLAYERS')
    `).run(sId2);
    settleSessionAtomic(db, { sessionId: sId2, actor: 'admin' });

    insertLedgerEntry(db, {
      entryType: 'FUND_CONTRIBUTION',
      memberId: anId,
      amount: 100000,
      fundCashDelta: 100000,
      memberBalanceDelta: 100000,
      paymentMethod: 'TRANSFER',
      description: 'An đóng tiền',
      createdBy: 'admin',
    });

    assert.throws(() => deleteSessionAtomic(db, { sessionId: sId2, actor: 'admin' }), /không thể xóa/);
  } finally {
    cleanup();
  }
});
