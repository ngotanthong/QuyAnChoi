import express from 'express';
import { z } from 'zod';
import {
  checkLoginRateLimit,
  clearLoginFailures,
  clearSessionCookie,
  createSession,
  getAdminFromRequest,
  getClientIp,
  hashPassword,
  recordLoginFailure,
  requireAdmin,
  revokeSession,
  setSessionCookie,
  verifyPassword,
} from '../auth.js';
import { writeAuditLog } from '../db.js';

const setupSchema = z.object({
  username: z.string().trim().min(3, 'Tên đăng nhập tối thiểu 3 ký tự').max(40).regex(/^[a-zA-Z0-9._-]+$/, 'Chỉ dùng chữ không dấu, số, ., _, -'),
  password: z.string().min(8, 'Mật khẩu tối thiểu 8 ký tự').max(128),
  displayName: z.string().trim().min(1).max(60).optional(),
});

const loginSchema = z.object({
  username: z.string().trim().min(1, 'Nhập tên đăng nhập'),
  password: z.string().min(1, 'Nhập mật khẩu'),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'Mật khẩu mới tối thiểu 8 ký tự').max(128),
});

export function createAuthRouter(db) {
  const router = express.Router();

  router.get('/me', (req, res) => {
    const adminCount = db.prepare('SELECT COUNT(*) AS cnt FROM admins').get().cnt;
    const admin = getAdminFromRequest(db, req);
    res.json({
      needsSetup: adminCount === 0,
      authenticated: Boolean(admin),
      admin: admin ? { id: admin.id, username: admin.username, displayName: admin.displayName } : null,
    });
  });

  router.post('/setup', (req, res) => {
    const adminCount = db.prepare('SELECT COUNT(*) AS cnt FROM admins').get().cnt;
    if (adminCount > 0) {
      return res.status(409).json({ error: 'Hệ thống đã có tài khoản Admin. Vui lòng đăng nhập.' });
    }
    const parsed = setupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' });
    }
    const { username, password, displayName } = parsed.data;
    const hash = hashPassword(password);
    const result = db.prepare(`
      INSERT INTO admins (username, password_hash, display_name)
      VALUES (?, ?, ?)
    `).run(username, hash, displayName || username);

    const adminId = Number(result.lastInsertRowid);
    const { token, expiresAt } = createSession(db, adminId, req);
    setSessionCookie(res, token, expiresAt);

    writeAuditLog(db, {
      action: 'ADMIN_SETUP',
      entityType: 'admin',
      entityId: adminId,
      actor: username,
      reason: 'Khởi tạo tài khoản Admin lần đầu',
      after: { username, displayName: displayName || username },
      ip: getClientIp(req),
    });

    res.status(201).json({
      authenticated: true,
      admin: { id: adminId, username, displayName: displayName || username },
    });
  });

  router.post('/login', (req, res) => {
    const ip = getClientIp(req);
    const limit = checkLoginRateLimit(ip);
    if (!limit.allowed) {
      return res.status(429).json({
        error: `Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ${Math.ceil(limit.retryAfterSec / 60)} phút.`,
      });
    }

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Thông tin đăng nhập chưa đủ.' });
    }

    const { username, password } = parsed.data;
    const row = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
    if (!row || !verifyPassword(password, row.password_hash)) {
      recordLoginFailure(ip);
      return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
    }

    clearLoginFailures(ip);
    const { token, expiresAt } = createSession(db, row.id, req);
    setSessionCookie(res, token, expiresAt);

    writeAuditLog(db, {
      action: 'ADMIN_LOGIN',
      entityType: 'admin',
      entityId: row.id,
      actor: row.username,
      ip,
    });

    res.json({
      authenticated: true,
      admin: { id: row.id, username: row.username, displayName: row.display_name },
    });
  });

  router.post('/logout', (req, res) => {
    const admin = getAdminFromRequest(db, req);
    if (admin) {
      revokeSession(db, admin.tokenHash);
      writeAuditLog(db, {
        action: 'ADMIN_LOGOUT',
        entityType: 'admin',
        entityId: admin.id,
        actor: admin.username,
        ip: getClientIp(req),
      });
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  router.post('/change-password', requireAdmin(db), (req, res) => {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' });
    }
    const { currentPassword, newPassword } = parsed.data;
    const row = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id);
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      return res.status(400).json({ error: 'Mật khẩu hiện tại không đúng.' });
    }
    db.prepare(`UPDATE admins SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(hashPassword(newPassword), req.admin.id);

    // Revoke other sessions for safety
    db.prepare('DELETE FROM admin_sessions WHERE admin_id = ? AND token_hash != ?')
      .run(req.admin.id, req.admin.tokenHash);

    writeAuditLog(db, {
      action: 'ADMIN_CHANGE_PASSWORD',
      entityType: 'admin',
      entityId: req.admin.id,
      actor: req.admin.username,
      ip: getClientIp(req),
    });

    res.json({ ok: true });
  });

  return router;
}
