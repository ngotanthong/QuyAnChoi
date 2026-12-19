import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'qcl_admin_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hashHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

export async function createSession(db, adminId, req) {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_MS);

  await db.run('DELETE FROM admin_sessions WHERE expires_at <= ?', now.toISOString());

  await db.run(
    `INSERT INTO admin_sessions (token_hash, admin_id, created_at, expires_at, user_agent, ip)
     VALUES (?, ?, ?, ?, ?, ?)`,
    tokenHash,
    adminId,
    now.toISOString(),
    expires.toISOString(),
    String(req?.headers?.['user-agent'] || '').slice(0, 250),
    getClientIp(req)
  );

  return { token: rawToken, expiresAt: expires };
}

export async function getAdminFromRequest(db, req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;

  const tokenHash = hashToken(token);
  const row = await db.get(
    `SELECT a.id, a.username, a.display_name, s.expires_at, s.token_hash
     FROM admin_sessions s
     JOIN admins a ON a.id = s.admin_id
     WHERE s.token_hash = ?`,
    tokenHash
  );

  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await db.run('DELETE FROM admin_sessions WHERE token_hash = ?', tokenHash);
    return null;
  }

  return {
    id: Number(row.id),
    username: row.username,
    displayName: row.display_name,
    tokenHash: row.token_hash,
  };
}

export async function revokeSession(db, tokenHash) {
  if (!tokenHash) return;
  await db.run('DELETE FROM admin_sessions WHERE token_hash = ?', tokenHash);
}

function shouldUseSecureCookie() {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  return process.env.VERCEL === '1';
}

export function setSessionCookie(res, token, expiresAt) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Expires=${expiresAt.toUTCString()}`,
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (shouldUseSecureCookie()) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (shouldUseSecureCookie()) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function getClientIp(req) {
  const forwarded = req?.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return String(req?.socket?.remoteAddress || '').slice(0, 64);
}

export async function bootstrapAdminFromEnv(db) {
  const row = await db.get('SELECT COUNT(*) AS cnt FROM admins');
  if (Number(row?.cnt || 0) > 0) return;

  const username = (process.env.ADMIN_USERNAME || '').trim();
  const password = process.env.ADMIN_PASSWORD || '';
  if (username && password.length >= 8) {
    await db.run(
      `INSERT INTO admins (username, password_hash, display_name) VALUES (?, ?, ?)`,
      username,
      hashPassword(password),
      username
    );
    console.log(`[Auth] Đã khởi tạo tài khoản Admin "${username}" từ biến môi trường.`);
  }
}

const loginAttempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

export function checkLoginRateLimit(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    return { allowed: true, remaining: MAX_ATTEMPTS };
  }
  if (rec.count >= MAX_ATTEMPTS) {
    const retryAfterSec = Math.ceil((rec.resetAt - now) / 1000);
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, remaining: MAX_ATTEMPTS - rec.count };
}

export function recordLoginFailure(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    rec.count += 1;
  }
}

export function clearLoginFailures(ip) {
  loginAttempts.delete(ip);
}

export function requireAdmin(db) {
  return async (req, res, next) => {
    try {
      const admin = await getAdminFromRequest(db, req);
      if (!admin) {
        return res.status(401).json({ error: 'Vui lòng đăng nhập Admin để thực hiện thao tác này.' });
      }
      req.admin = admin;
      next();
    } catch (err) {
      next(err);
    }
  };
}
