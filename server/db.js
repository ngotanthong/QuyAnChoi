import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_DB_PATH = process.env.DB_PATH || path.resolve(process.cwd(), 'data', 'badminton.sqlite');
const DEFAULT_BACKUP_DIR = process.env.BACKUP_DIR || path.resolve(process.cwd(), 'data', 'backups');

export function getDbPath() {
  return path.resolve(DEFAULT_DB_PATH);
}

export function getBackupDir() {
  return path.resolve(DEFAULT_BACKUP_DIR);
}

export function createDatabase(dbPath = getDbPath()) {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');

  migrate(db);
  return db;
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY,
      admin_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      user_agent TEXT,
      ip TEXT,
      FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      nickname TEXT,
      phone TEXT,
      gender TEXT NOT NULL CHECK(gender IN ('MALE', 'FEMALE')),
      is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
      note TEXT,
      avatar_color TEXT NOT NULL DEFAULT '#2563eb',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      play_date TEXT NOT NULL,
      start_time TEXT,
      end_time TEXT,
      location TEXT,
      court_count INTEGER NOT NULL DEFAULT 1 CHECK(court_count >= 1),
      shuttle_male_x2 INTEGER NOT NULL DEFAULT 0 CHECK(shuttle_male_x2 IN (0, 1)),
      status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT', 'SETTLED')),
      notes TEXT,
      settlement_version INTEGER NOT NULL DEFAULT 0,
      settled_at TEXT,
      settled_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS session_court_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      member_id INTEGER NOT NULL,
      present INTEGER NOT NULL DEFAULT 1 CHECK(present IN (0, 1)),
      guest_male_count INTEGER NOT NULL DEFAULT 0 CHECK(guest_male_count >= 0),
      guest_female_count INTEGER NOT NULL DEFAULT 0 CHECK(guest_female_count >= 0),
      guest_unspecified_count INTEGER NOT NULL DEFAULT 0 CHECK(guest_unspecified_count >= 0),
      guest_note TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(session_id, member_id),
      FOREIGN KEY (session_id) REFERENCES sessions(id),
      FOREIGN KEY (member_id) REFERENCES members(id)
    );

    CREATE TABLE IF NOT EXISTS session_food_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      member_id INTEGER NOT NULL,
      present INTEGER NOT NULL DEFAULT 1 CHECK(present IN (0, 1)),
      guest_count INTEGER NOT NULL DEFAULT 0 CHECK(guest_count >= 0),
      guest_note TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(session_id, member_id),
      FOREIGN KEY (session_id) REFERENCES sessions(id),
      FOREIGN KEY (member_id) REFERENCES members(id)
    );

    CREATE TABLE IF NOT EXISTS session_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('COURT', 'SHUTTLE', 'FOOD', 'DRINK', 'OTHER')),
      title TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount >= 0),
      payer_type TEXT NOT NULL CHECK(payer_type IN ('FUND', 'MEMBER')),
      payer_member_id INTEGER,
      allocation_rule TEXT NOT NULL CHECK(allocation_rule IN (
        'EQUAL_PLAYERS',
        'SHUTTLE_RULE',
        'EQUAL_FOOD',
        'DRINK_BY_ITEM',
        'EQUAL_ALL_ATTENDED',
        'EQUAL_CUSTOM',
        'SPECIFIC_MEMBER',
        'FUND_ABSORBED'
      )),
      allocation_config_json TEXT NOT NULL DEFAULT '{}',
      note TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK((payer_type = 'FUND' AND payer_member_id IS NULL) OR (payer_type = 'MEMBER' AND payer_member_id IS NOT NULL)),
      FOREIGN KEY (session_id) REFERENCES sessions(id),
      FOREIGN KEY (payer_member_id) REFERENCES members(id)
    );

    CREATE TABLE IF NOT EXISTS session_drink_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      expense_id INTEGER,
      member_id INTEGER NOT NULL,
      drink_name TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      unit_price INTEGER NOT NULL CHECK(unit_price >= 0),
      amount INTEGER NOT NULL CHECK(amount >= 0),
      note TEXT,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (session_id) REFERENCES sessions(id),
      FOREIGN KEY (expense_id) REFERENCES session_expenses(id),
      FOREIGN KEY (member_id) REFERENCES members(id)
    );

    CREATE TABLE IF NOT EXISTS session_settlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      version INTEGER NOT NULL,
      is_adjustment INTEGER NOT NULL DEFAULT 0 CHECK(is_adjustment IN (0, 1)),
      reason TEXT,
      summary_json TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(session_id, version),
      FOREIGN KEY (session_id) REFERENCES sessions(id)
    );

    CREATE TABLE IF NOT EXISTS session_settlement_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      settlement_id INTEGER NOT NULL,
      session_id INTEGER NOT NULL,
      member_id INTEGER NOT NULL,
      court_share INTEGER NOT NULL DEFAULT 0,
      shuttle_share INTEGER NOT NULL DEFAULT 0,
      food_share INTEGER NOT NULL DEFAULT 0,
      drink_share INTEGER NOT NULL DEFAULT 0,
      other_share INTEGER NOT NULL DEFAULT 0,
      total_charge INTEGER NOT NULL DEFAULT 0,
      advance_amount INTEGER NOT NULL DEFAULT 0,
      net_delta INTEGER NOT NULL DEFAULT 0,
      breakdown_json TEXT NOT NULL DEFAULT '{}',
      FOREIGN KEY (settlement_id) REFERENCES session_settlements(id),
      FOREIGN KEY (session_id) REFERENCES sessions(id),
      FOREIGN KEY (member_id) REFERENCES members(id)
    );

    CREATE TABLE IF NOT EXISTS ledger_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      entry_type TEXT NOT NULL CHECK(entry_type IN (
        'FUND_CONTRIBUTION',
        'MEMBER_REFUND',
        'MEMBER_ADVANCE',
        'FUND_DIRECT_EXPENSE',
        'SESSION_CHARGE',
        'FUND_INCOME_OTHER',
        'FUND_EXPENSE_OTHER',
        'ADJUSTMENT',
        'REVERSAL'
      )),
      member_id INTEGER,
      session_id INTEGER,
      expense_id INTEGER,
      amount INTEGER NOT NULL CHECK(amount >= 0),
      fund_cash_delta INTEGER NOT NULL,
      member_balance_delta INTEGER NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'INTERNAL' CHECK(payment_method IN ('CASH', 'TRANSFER', 'INTERNAL')),
      reference_code TEXT,
      description TEXT NOT NULL,
      reversal_of_id INTEGER UNIQUE,
      idempotency_key TEXT UNIQUE,
      occurred_at TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (member_id) REFERENCES members(id),
      FOREIGN KEY (session_id) REFERENCES sessions(id),
      FOREIGN KEY (expense_id) REFERENCES session_expenses(id),
      FOREIGN KEY (reversal_of_id) REFERENCES ledger_entries(id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      actor TEXT NOT NULL,
      reason TEXT,
      before_json TEXT,
      after_json TEXT,
      ip TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_ledger_member ON ledger_entries(member_id);
    CREATE INDEX IF NOT EXISTS idx_ledger_session ON ledger_entries(session_id);
    CREATE INDEX IF NOT EXISTS idx_ledger_occurred ON ledger_entries(occurred_at);
    CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(play_date);
    CREATE INDEX IF NOT EXISTS idx_expenses_session ON session_expenses(session_id);
    CREATE INDEX IF NOT EXISTS idx_drinks_session ON session_drink_items(session_id);

    -- Database-level immutability triggers: financial history cannot be updated or deleted
    CREATE TRIGGER IF NOT EXISTS trg_ledger_no_update
    BEFORE UPDATE ON ledger_entries
    BEGIN
      SELECT RAISE(ABORT, 'ledger_entries is immutable and cannot be updated');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_ledger_no_delete
    BEFORE DELETE ON ledger_entries
    BEGIN
      SELECT RAISE(ABORT, 'ledger_entries is immutable and cannot be deleted');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_audit_no_update
    BEFORE UPDATE ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'audit_logs is immutable and cannot be updated');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_audit_no_delete
    BEFORE DELETE ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'audit_logs is immutable and cannot be deleted');
    END;
  `);

  // Seed default settings if absent
  const defaultSettings = {
    club_info: {
      name: 'CLB Cầu Lông',
      subtitle: 'Quản lý quỹ & chia tiền minh bạch',
      default_location: 'Sân cầu lông',
      default_start_time: '18:00',
      default_end_time: '20:00',
    },
    defaults: {
      court_price: 240000,
      shuttle_price: 160000,
      drink_catalog: [
        { name: 'Nước suối', unit_price: 10000 },
        { name: 'Revive / Pocari', unit_price: 15000 },
        { name: 'Sting / Bò húc', unit_price: 18000 },
      ],
    },
    bank_info: {
      bank_bin: '',
      bank_name: '',
      account_number: '',
      account_name: '',
      transfer_prefix: 'QCL',
    },
  };

  const getStmt = db.prepare('SELECT key FROM app_settings WHERE key = ?');
  const insertStmt = db.prepare('INSERT INTO app_settings (key, value_json) VALUES (?, ?)');
  for (const [k, v] of Object.entries(defaultSettings)) {
    if (!getStmt.get(k)) {
      insertStmt.run(k, JSON.stringify(v));
    }
  }

  // Safe incremental migration for soft-delete columns on sessions
  const sessionCols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
  if (!sessionCols.includes('is_deleted')) {
    db.exec('ALTER TABLE sessions ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0;');
  }
  if (!sessionCols.includes('deleted_at')) {
    db.exec('ALTER TABLE sessions ADD COLUMN deleted_at TEXT;');
  }
  if (!sessionCols.includes('deleted_by')) {
    db.exec('ALTER TABLE sessions ADD COLUMN deleted_by TEXT;');
  }
  if (!sessionCols.includes('delete_reason')) {
    db.exec('ALTER TABLE sessions ADD COLUMN delete_reason TEXT;');
  }
}

export function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

export function writeAuditLog(db, { action, entityType, entityId, actor, reason = null, before = null, after = null, ip = null }) {
  db.prepare(`
    INSERT INTO audit_logs (action, entity_type, entity_id, actor, reason, before_json, after_json, ip)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    action,
    entityType,
    entityId != null ? String(entityId) : null,
    actor || 'system',
    reason || null,
    before != null ? JSON.stringify(before) : null,
    after != null ? JSON.stringify(after) : null,
    ip || null
  );
}

export function createBackupFile(db, targetDir = getBackupDir()) {
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `badminton-backup-${stamp}.sqlite`;
  const destPath = path.join(targetDir, fileName);
  const escaped = destPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}';`);
  return { fileName, destPath, size: fs.statSync(destPath).size, createdAt: new Date().toISOString() };
}

export function runIntegrityCheck(db) {
  const sqliteCheck = db.prepare('PRAGMA integrity_check;').all();
  const fkCheck = db.prepare('PRAGMA foreign_key_check;').all();

  const cashRow = db.prepare('SELECT COALESCE(SUM(fund_cash_delta), 0) AS cash FROM ledger_entries').get();
  const memberSums = db.prepare(`
    SELECT m.id, m.name, COALESCE(SUM(l.member_balance_delta), 0) AS balance
    FROM members m
    LEFT JOIN ledger_entries l ON l.member_id = m.id
    GROUP BY m.id
  `).all();

  const totalReceivable = memberSums.reduce((acc, r) => acc + (r.balance < 0 ? -r.balance : 0), 0);
  const totalPayable = memberSums.reduce((acc, r) => acc + (r.balance > 0 ? r.balance : 0), 0);
  const netMemberBalance = memberSums.reduce((acc, r) => acc + r.balance, 0);

  // Accounting equation check:
  // Every entry's (fund_cash_delta - member_balance_delta) equals net fund income/expense:
  //   FUND_CONTRIBUTION: +x - (+x) = 0
  //   MEMBER_REFUND:     -x - (-x) = 0
  //   MEMBER_ADVANCE:     0 - (+x) = -x (fund incurred expense)
  //   FUND_DIRECT_EXP:   -x -   0  = -x (fund incurred expense)
  //   SESSION_CHARGE:     0 - (-x) = +x (member owes fund for session)
  //   FUND_INCOME_OTHER: +x -   0  = +x
  //   FUND_EXPENSE_OTHER:-x -   0  = -x
  // So: fund_cash_balance - SUM(member_balance) === SUM(fund_cash_delta - member_balance_delta)
  const netEquityRow = db.prepare(`
    SELECT COALESCE(SUM(fund_cash_delta - member_balance_delta), 0) AS net_equity
    FROM ledger_entries
  `).get();
  const expectedEquity = cashRow.cash - netMemberBalance;
  const ledgerEntryCount = db.prepare('SELECT COUNT(*) AS cnt FROM ledger_entries').get().cnt;

  return {
    sqliteOk: sqliteCheck.length === 1 && sqliteCheck[0].integrity_check === 'ok',
    sqliteMessages: sqliteCheck.map((r) => r.integrity_check),
    foreignKeysOk: fkCheck.length === 0,
    foreignKeyViolations: fkCheck,
    accountingOk: expectedEquity === netEquityRow.net_equity,
    ledgerEntryCount,
    fundCashBalance: cashRow.cash,
    totalReceivable,
    totalPayable,
    netMemberBalance,
    netFundEquity: netEquityRow.net_equity,
    checkedAt: new Date().toISOString(),
  };
}
