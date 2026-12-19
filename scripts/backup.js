import { createBackupFile, createDatabase, getBackupDir, getDbPath, runIntegrityCheck } from '../server/db.js';

const db = createDatabase(getDbPath());
const check = runIntegrityCheck(db);

if (!check.sqliteOk || !check.foreignKeysOk || !check.accountingOk) {
  console.error('❌ Cảnh báo toàn vẹn dữ liệu:', JSON.stringify(check, null, 2));
  process.exitCode = 1;
} else {
  const backup = createBackupFile(db, getBackupDir());
  console.log(`✅ Đã sao lưu thành công: ${backup.destPath} (${(backup.size / 1024).toFixed(1)} KB)`);
  console.log(`   Tiền thực tế quỹ: ${check.fundCashBalance.toLocaleString('vi-VN')}₫ | Số bút toán: ${check.ledgerEntryCount}`);
}
db.close();
