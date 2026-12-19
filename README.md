# Quỹ Cầu Lông 🏸

Website quản lý quỹ cầu lông **Mobile-first PWA** (cài được lên màn hình chính điện thoại như app), thiết kế theo theme **ZFlow** (`tweakcn.com/themes/cmn5czngq000204l4hydwhlao`), backend Node.js + **SQLite** (built-in `node:sqlite`) với sổ cái (**ledger**) bất biến và giao dịch nguyên tử.

## Tính năng chính

### Thành viên (xem công khai, không cần đăng nhập)
- Xem **tiền thực tế quỹ**, tổng phải thu (thành viên âm), tổng phải trả (quỹ nợ thành viên), tài sản ròng.
- Xem chi tiết từng buổi đánh đã chốt (sân, cầu, ăn, nước, khác, chế độ Nam x2, khách đi cùng).
- Xem hồ sơ và lịch sử giao dịch số dư từng cá nhân.
- **Quét mã VietQR tự động** khi thành viên còn nợ quỹ (nếu Admin đã cấu hình STK ngân hàng).
- Xem sổ quỹ minh bạch & biểu đồ thống kê chi phí / dòng tiền / chuyên cần.

### Admin (đăng nhập bảo mật scrypt + HttpOnly session)
- **Thiết lập Admin lần đầu** ngay trên giao diện web (không hardcode mật khẩu trong mã nguồn).
- Quản lý thành viên cố định (không xóa cứng lịch sử — chỉ chuyển ngưng hoạt động).
- Quản lý buổi đánh & điểm danh siêu nhanh với nút **`−` / `+`**:
  - **Danh sách sân cầu** và **danh sách ăn uống độc lập hoàn toàn**.
  - Khách vãng lai không cần lưu hồ sơ riêng, gắn trực tiếp vào tài khoản người dẫn.
  - Phân loại giới tính khách (Nam / Nữ) — bắt buộc khi bật chế độ **Nam x2 tiền cầu**.
- Quản lý chi phí với làm tròn **Hamilton (zero-leakage)**: tổng phân bổ luôn bằng chính xác tổng chi phí.
  - Tiền sân chia đều người đánh.
  - Tiền cầu chia đều (hoặc **Nam x2 / Nữ x1** khi bật — chỉ áp dụng cho tiền cầu).
  - Tiền ăn chỉ chia cho người trong danh sách ăn uống.
  - Nước uống tính theo **số chai × đơn giá snapshot** tại thời điểm ghi nhận.
  - Chi phí khác hỗ trợ 6 quy tắc phân bổ riêng.
- **Chốt quyết toán nguyên tử** (`BEGIN IMMEDIATE`): khóa bản buổi đã chốt, không cho sửa trực tiếp; mọi chỉnh sửa sau chốt bắt buộc đi qua **Điều chỉnh sau chốt** có lý do, tăng phiên bản (`v2`, `v3`...) và ghi bút toán chênh lệch (`ADJUSTMENT`) + nhật ký kiểm toán (`audit_logs`).
- **Sổ quỹ bất biến** (có SQLite trigger chặn `UPDATE` và `DELETE` ở cấp DB):
  - Phân biệt rõ **tiền thực tế quỹ** và **số dư thành viên** (ứng tiền không làm giảm tiền thực tế quỹ cho đến khi Admin tạo giao dịch **Hoàn tiền** riêng).
  - Kiểm tra chống trùng (`idempotency_key` UNIQUE + cảnh báo giao dịch tương tự trong 2 phút).
  - Đảo bút toán (`REVERSAL`) thay vì xóa giao dịch.
- **Backup & Export**: Sao lưu SQLite an toàn (`VACUUM INTO`), tải `.sqlite`, JSON đầy đủ và CSV (mở trực tiếp bằng Excel / Google Sheets).

---

## Yêu cầu hệ thống
- Node.js **>= 22.5.0** (khuyến nghị Node 22 LTS hoặc Node 24/26) — sử dụng module `node:sqlite` tích hợp sẵn, không cần biên dịch C++ addon.

## Cài đặt & chạy local

```bash
# 1. Cài đặt thư viện
npm install

# 2. (Tùy chọn) Tạo file cấu hình từ mẫu
cp .env.example .env

# 3. Chạy môi trường phát triển (Frontend :5173 + Backend :3001)
npm run dev
```

Mở trình duyệt tại `http://localhost:5173`. Lần đầu bấm nút **Admin / Thiết lập** để tạo tài khoản quản trị.

### Chạy bản Production (1 cổng duy nhất)

```bash
npm run build
npm start
```

Mở `http://localhost:3001`.

### Chạy kiểm thử nghiệp vụ & ledger

```bash
npm test
```

---

## Thêm vào màn hình chính điện thoại (PWA)
- **iPhone (Safari)**: Mở link web → bấm nút **Chia sẻ (Share)** → chọn **Thêm vào Màn hình chính (Add to Home Screen)**.
- **Android (Chrome)**: Mở link web → bấm menu `⋮` → chọn **Cài đặt ứng dụng / Thêm vào màn hình chính**.

---

## Sao lưu & Khôi phục dữ liệu (Backup & Restore)

### Sao lưu (Backup)
1. **Trên giao diện web** (Admin): Vào **Cài đặt & Sao lưu** → bấm **Tạo bản sao lưu trên máy chủ**, **Tải SQLite (.sqlite)**, **Tải JSON đầy đủ**, hoặc xuất **CSV** cho Excel/Google Sheets.
2. **Bằng dòng lệnh / Cron**:
   ```bash
   npm run backup
   ```
   Bản sao lưu được tạo bằng `VACUUM INTO` (an toàn ngay cả khi database đang chạy ở chế độ WAL) và lưu tại `BACKUP_DIR` (mặc định `./data/backups/`).

### Khôi phục (Restore)
1. Dừng server đang chạy (`Ctrl + C` hoặc `pm2 stop ...`).
2. Sao lưu lại file DB hiện tại để phòng hờ:
   ```bash
   cp data/badminton.sqlite data/badminton.sqlite.before-restore
   ```
3. Xóa các file WAL/SHM cũ (nếu có) và chép file backup đè vào `DB_PATH`:
   ```bash
   rm -f data/badminton.sqlite-wal data/badminton.sqlite-shm
   cp data/backups/badminton-backup-XXXX.sqlite data/badminton.sqlite
   ```
4. Khởi động lại server (`npm start`), đăng nhập Admin và vào **Cài đặt & Sao lưu** kiểm tra mục **Kiểm tra toàn vẹn sổ quỹ & DB** báo **An toàn / Khớp 100%**.

## Triển khai thực tế (Deploy)
- Gắn volume/ổ đĩa bền vững cho thư mục `./data` (hoặc đặt biến môi trường `DB_PATH` & `BACKUP_DIR` trỏ tới ổ bền vững).
- Khi chạy sau HTTPS (Nginx / Caddy / Railway / Fly.io / Render), đặt `COOKIE_SECURE=true` và `NODE_ENV=production` trong `.env`.
- **Không commit file `.env` hoặc `./data` lên Git.**
