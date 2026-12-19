import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootstrapAdminFromEnv } from './auth.js';
import { createDatabase, getDbPath, isRemoteDb } from './db.js';
import { createAdminRouter } from './routes/admin.js';
import { createAuthRouter } from './routes/auth.js';
import { createPublicRouter } from './routes/public.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function loadEnvFile() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile();

let cachedAppPromise = null;

export async function getApp() {
  if (cachedAppPromise) return cachedAppPromise;

  cachedAppPromise = (async () => {
    const db = await createDatabase();
    await bootstrapAdminFromEnv(db);

    const app = express();
    app.disable('x-powered-by');

    app.use((_req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
      next();
    });

    app.use(express.json({ limit: '2mb' }));

    const allowedOrigins = new Set(
      (process.env.ALLOWED_ORIGINS || 'http://localhost:5173,http://localhost:3001')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );

    app.use('/api', (req, res, next) => {
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        const origin = req.headers.origin;
        if (origin) {
          const host = req.headers.host;
          let sameHost = false;
          try {
            sameHost = new URL(origin).host === host;
          } catch {
            sameHost = false;
          }
          if (!sameHost && !allowedOrigins.has(origin)) {
            return res.status(403).json({ error: 'Yêu cầu bị từ chối do Origin không hợp lệ.' });
          }
        }
      }
      next();
    });

    app.use('/api/auth', createAuthRouter(db));
    app.use('/api/admin', createAdminRouter(db));
    app.use('/api', createPublicRouter(db));

    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'API endpoint không tồn tại.' });
    });

    // Serve built Vite frontend when running standalone Node server (not Vercel)
    if (process.env.VERCEL !== '1') {
      const distDir = path.join(ROOT_DIR, 'dist');
      if (fs.existsSync(distDir)) {
        app.use(express.static(distDir, {
          index: false,
          maxAge: '1h',
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest') || filePath.endsWith('.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        }));
        app.get(/^\/(?!api\/).*/, (_req, res) => {
          res.sendFile(path.join(distDir, 'index.html'));
        });
      }
    }

    app.use((err, _req, res, _next) => {
      const status = err.status || 500;
      if (status >= 500) {
        console.error('[Server Error]', err);
      }
      res.status(status).json({
        error: status >= 500 && process.env.NODE_ENV === 'production' ? 'Đã xảy ra lỗi hệ thống.' : err.message,
      });
    });

    return app;
  })();

  return cachedAppPromise;
}

// Start standalone HTTP server only when executed directly (not imported by Vercel)
const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isEntrypoint) {
  const PORT = Number(process.env.PORT || 3001);
  getApp().then((app) => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`🏸 Quỹ Cầu Lông API đang chạy tại http://localhost:${PORT}`);
      console.log(isRemoteDb() ? '☁️  Database: Turso Cloud (libSQL)' : `🗄️  Database SQLite: ${getDbPath()}`);
    });
  }).catch((err) => {
    console.error('Không thể khởi động server:', err);
    process.exit(1);
  });
}
