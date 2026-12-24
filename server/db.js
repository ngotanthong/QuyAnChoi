import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';

const DEFAULT_DB_PATH = process.env.DB_PATH || path.resolve(process.cwd(), 'data', 'badminton.sqlite');
const DEFAULT_BACKUP_DIR = process.env.BACKUP_DIR || path.resolve(process.cwd(), 'data', 'backups');

export function getDbPath() {
  return path.resolve(DEFAULT_DB_PATH);
}

export function getBackupDir() {
  return path.resolve(DEFAULT_BACKUP_DIR);
}

export function isRemoteDb() {
  return Boolean(process.env.TURSO_DATABASE_URL && process.env.TURSO_DATABASE_URL.trim());
}

function normalizeArgs(args) {
  if (args.length === 1 && Array.isArray(args[0])) return args[0];
  return args.map((v) => (v === undefined ? null : v));
}

function wrapExecutor(execObj) {
  return {
    async get(sql, ...args) {
      const res = await execObj.execute({ sql, args: normalizeArgs(args) });
      return res.rows[0];
    },
    async all(sql, ...args) {
      const res = await execObj.execute({ sql, args: normalizeArgs(args) });
      return res.rows;
    },
    async run(sql, ...args) {
      const res = await execObj.execute({ sql, args: normalizeArgs(args) });
      return {
        lastInsertRowid: res.lastInsertRowid != null ? Number(res.lastInsertRowid) : 0,
        changes: res.rowsAffected || 0,
      };
    },
    async exec(sql) {
      await execObj.executeMultiple(sql);
    },
  };
}

export async function createDatabase(customFilePath = null) {
  let client;
  const remoteUrl = (process.env.TURSO_DATABASE_URL || '').trim();

  if (!customFilePath && remoteUrl) {
    client = createClient({
      url: remoteUrl,
      authToken: (process.env.TURSO_AUTH_TOKEN || '').trim() || undefined,
    });
  } else {
    const filePath = path.resolve(customFilePath || getDbPath());
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    client = createClient({ url: `file:${filePath}` });
    await client.execute('PRAGMA journal_mode = WAL;');
    await client.execute('PRAGMA busy_timeout = 5000;');
    await client.execute('PRAGMA synchronous = NORMAL;');
  }

  await client.execute('PRAGMA foreign_keys = ON;');

  const db = {
    ...wrapExecutor(client),
    rawClient: client,
    isRemote: !customFilePath && Boolean(remoteUrl),
    async transaction(fn) {
      const tx = await client.transaction('write');
      try {
        const wrappedTx = wrapExecutor(tx);
        const result = await fn(wrappedTx);
        await tx.commit();
        return result;
      } catch (err) {
        try {
          await tx.rollback();
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    },
    close() {
      client.close();
    },
  };

  // Fast-path for remote Turso serverless cold starts:
  // If schema is already initialized (sessions.is_deleted and activity_logs exist), skip heavy multi-statement DDL.
  if (db.isRemote) {
    try {
      await db.get('SELECT is_deleted FROM sessions LIMIT 1');
      await db.get('SELECT id FROM activity_logs LIMIT 1');
      await db.get('SELECT id FROM payment_reports LIMIT 1');
      return db;
    } catch {
      // Schema not yet initialized or missing column/table -> run full migrate
    }
  }

  await migrate(db);
  return db;
}

async function migrate(db) {
  await db.exec(`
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
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      deleted_by TEXT,
      delete_reason TEXT,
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

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id TEXT NOT NULL,
      member_id INTEGER,
      member_name TEXT,
      action TEXT NOT NULL,
      target_id TEXT,
      meta_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS payment_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER NOT NULL,
      member_name TEXT,
      amount INTEGER NOT NULL CHECK(amount > 0),
      note TEXT,
      device_id TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'APPROVED', 'REJECTED')),
      ledger_entry_id INTEGER,
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE,
      FOREIGN KEY (ledger_entry_id) REFERENCES ledger_entries(id)
    );

    CREATE INDEX IF NOT EXISTS idx_ledger_member ON ledger_entries(member_id);
    CREATE INDEX IF NOT EXISTS idx_ledger_session ON ledger_entries(session_id);
    CREATE INDEX IF NOT EXISTS idx_ledger_occurred ON ledger_entries(occurred_at);
    CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(play_date);
    CREATE INDEX IF NOT EXISTS idx_expenses_session ON session_expenses(session_id);
    CREATE INDEX IF NOT EXISTS idx_drinks_session ON session_drink_items(session_id);
    CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_activity_member ON activity_logs(member_id);
    CREATE INDEX IF NOT EXISTS idx_activity_device ON activity_logs(device_id);
    CREATE INDEX IF NOT EXISTS idx_payment_reports_status ON payment_reports(status, created_at);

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

  // Safe incremental migration for existing local DBs
  const sessionCols = (await db.all('PRAGMA table_info(sessions);')).map((c) => c.name);
  if (!sessionCols.includes('is_deleted')) {
    await db.exec('ALTER TABLE sessions ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0;');
  }
  if (!sessionCols.includes('deleted_at')) {
    await db.exec('ALTER TABLE sessions ADD COLUMN deleted_at TEXT;');
  }
  if (!sessionCols.includes('deleted_by')) {
    await db.exec('ALTER TABLE sessions ADD COLUMN deleted_by TEXT;');
  }
  if (!sessionCols.includes('delete_reason')) {
    await db.exec('ALTER TABLE sessions ADD COLUMN delete_reason TEXT;');
  }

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

  for (const [k, v] of Object.entries(defaultSettings)) {
    const existing = await db.get('SELECT key FROM app_settings WHERE key = ?', k);
    if (!existing) {
      await db.run('INSERT INTO app_settings (key, value_json) VALUES (?, ?)', k, JSON.stringify(v));
    }
  }
}

export async function withTransaction(db, fn) {
  return db.transaction(fn);
}

export async function writeAuditLog(db, { action, entityType, entityId, actor, reason = null, before = null, after = null, ip = null }) {
  await db.run(
    `INSERT INTO audit_logs (action, entity_type, entity_id, actor, reason, before_json, after_json, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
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

export async function createBackupFile(db, targetDir = getBackupDir()) {
  if (db.isRemote) {
    throw new Error('Đang dùng Turso Cloud DB — hãy dùng nút "Tải JSON đầy đủ" hoặc "CSV" để sao lưu.');
  }
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `badminton-backup-${stamp}.sqlite`;
  const destPath = path.join(targetDir, fileName);
  const escaped = destPath.replace(/'/g, "''");
  await db.exec(`VACUUM INTO '${escaped}';`);
  return { fileName, destPath, size: fs.statSync(destPath).size, createdAt: new Date().toISOString() };
}

export async function runIntegrityCheck(db) {
  let sqliteOk = true;
  let sqliteMessages = ['ok'];
  let foreignKeysOk = true;
  let fkCheck = [];

  if (!db.isRemote) {
    try {
      const sqliteCheck = await db.all('PRAGMA integrity_check;');
      sqliteOk = sqliteCheck.length === 1 && sqliteCheck[0].integrity_check === 'ok';
      sqliteMessages = sqliteCheck.map((r) => r.integrity_check);
      fkCheck = await db.all('PRAGMA foreign_key_check;');
      foreignKeysOk = fkCheck.length === 0;
    } catch {
      // ignore if unsupported
    }
  }

  const cashRow = await db.get('SELECT COALESCE(SUM(fund_cash_delta), 0) AS cash FROM ledger_entries');
  const memberSums = await db.all(`
    SELECT m.id, m.name, COALESCE(SUM(l.member_balance_delta), 0) AS balance
    FROM members m
    LEFT JOIN ledger_entries l ON l.member_id = m.id
    GROUP BY m.id
  `);

  const totalReceivable = memberSums.reduce((acc, r) => acc + (Number(r.balance) < 0 ? -Number(r.balance) : 0), 0);
  const totalPayable = memberSums.reduce((acc, r) => acc + (Number(r.balance) > 0 ? Number(r.balance) : 0), 0);
  const netMemberBalance = memberSums.reduce((acc, r) => acc + Number(r.balance), 0);

  const netEquityRow = await db.get(`
    SELECT COALESCE(SUM(fund_cash_delta - member_balance_delta), 0) AS net_equity
    FROM ledger_entries
  `);
  const fundCash = Number(cashRow?.cash || 0);
  const netEquity = Number(netEquityRow?.net_equity || 0);
  const expectedEquity = fundCash - netMemberBalance;
  const ledgerCountRow = await db.get('SELECT COUNT(*) AS cnt FROM ledger_entries');

  return {
    sqliteOk,
    sqliteMessages,
    foreignKeysOk,
    foreignKeyViolations: fkCheck,
    accountingOk: expectedEquity === netEquity,
    ledgerEntryCount: Number(ledgerCountRow?.cnt || 0),
    fundCashBalance: fundCash,
    totalReceivable,
    totalPayable,
    netMemberBalance,
    netFundEquity: netEquity,
    checkedAt: new Date().toISOString(),
  };
}
