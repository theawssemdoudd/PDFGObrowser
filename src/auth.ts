import crypto from 'node:crypto';
import { promisify } from 'node:util';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { getDb, type Db } from './db.js';
import {
  resolveTier,
  TIER_POLICIES,
  subscriptionIsActive,
  type MembershipTier,
  type SubscriptionRow,
  type TierPolicy,
} from './membership.js';

const scrypt = promisify(crypto.scrypt) as (
  pw: crypto.BinaryLike,
  salt: crypto.BinaryLike,
  keylen: number,
  opts: crypto.ScryptOptions
) => Promise<Buffer>;

export const COOKIE_NAME = 'pdfgo_sid';
const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
const SCRYPT = { N: 16384, r: 8, p: 1 } as const;

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: string;
}

export interface Identity {
  user: AuthUser | null;
  tier: MembershipTier;
  policy: TierPolicy;
  usageKey: string;
  subscription?: SubscriptionRow;
  sessionHash?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      pdfgo?: Identity;
    }
  }
}

// ---------- helpers ----------
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const newId = () => crypto.randomUUID();

export async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(pw, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

// Used to keep login timing similar whether or not the email exists.
const DUMMY_HASH_PROMISE = hashPassword('pdfgo-dummy-password');

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* ignore malformed cookie */
    }
  }
  return out;
}

function setSessionCookie(req: Request, res: Response, token: string, maxAgeMs: number) {
  const proto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  const isHttps = req.secure || proto === 'https';
  const sameSite = isHttps ? 'SameSite=None; Secure' : 'SameSite=Lax';
  res.append(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; ${sameSite}; Max-Age=${Math.floor(
      maxAgeMs / 1000
    )}`
  );
}

function clearSessionCookie(req: Request, res: Response) {
  setSessionCookie(req, res, '', 0);
}

async function createSession(db: Db, req: Request, res: Response, userId: string) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  await db.run(
    'INSERT INTO sessions (id_hash, user_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)',
    [sha256(token), userId, now, now + SESSION_MS, req.ip ?? null, String(req.get('user-agent') || '').slice(0, 255)]
  );
  setSessionCookie(req, res, token, SESSION_MS);
}

function isAdminEmail(email: string): boolean {
  return (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .includes(email);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function validateCredentials(email: unknown, password: unknown): { email: string; password: string } | string {
  const e = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const p = typeof password === 'string' ? password : '';
  if (!e || e.length > 254 || !EMAIL_RE.test(e)) return 'invalid_email';
  if (p.length < 8) return 'weak_password';
  if (p.length > 128) return 'password_too_long';
  return { email: e, password: p };
}

export function publicUser(u: AuthUser) {
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}

// ---------- identity middleware (runs for every /api request) ----------
export async function attachIdentity(req: Request, _res: Response, next: NextFunction) {
  try {
    const db = await getDb();
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
    let user: AuthUser | null = null;
    let sessionHash: string | undefined;

    if (token) {
      sessionHash = sha256(token);
      const row = await db.get<AuthUser & { expires_at: number }>(
        `SELECT u.id, u.email, u.name, u.role, s.expires_at
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.id_hash = ?`,
        [sessionHash]
      );
      if (row && row.expires_at > Date.now()) {
        user = { id: row.id, email: row.email, name: row.name, role: row.role };
      } else if (row) {
        await db.run('DELETE FROM sessions WHERE id_hash = ?', [sessionHash]);
      }
    }

    const { tier, subscription } = await resolveTier(db, user);
    req.pdfgo = {
      user,
      tier,
      policy: TIER_POLICIES[tier],
      usageKey: user ? `u:${user.id}` : `ip:${req.ip || 'unknown'}`,
      subscription,
      sessionHash: user ? sessionHash : undefined,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  if (!req.pdfgo?.user) {
    res.status(401).json({ detail: 'Please sign in to continue.', code: 'auth_required' });
    return;
  }
  next();
}

/** Reject cross-site state-changing requests (defence in depth on top of SameSite=Lax cookies). */
export function sameOriginOnly(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origin = req.get('origin');
  if (origin) {
    let ok = false;
    try {
      const o = new URL(origin);
      const fwdHost = String(req.get('x-forwarded-host') || '').split(',')[0].trim();
      const allowed = new Set<string>([req.get('host') || '', fwdHost].filter(Boolean));
      if (process.env.APP_URL) allowed.add(new URL(process.env.APP_URL).host);
      ok = allowed.has(o.host);
    } catch {
      ok = false;
    }
    if (!ok) {
      res.status(403).json({ detail: 'Cross-site request blocked.', code: 'bad_origin' });
      return;
    }
  }
  next();
}

// ---------- usage / history ----------
export const todayUtc = () => new Date().toISOString().slice(0, 10);

export async function getUsageToday(db: Db, key: string): Promise<number> {
  const row = await db.get<{ count: number }>('SELECT count FROM usage WHERE key = ? AND day = ?', [key, todayUtc()]);
  return Number(row?.count || 0);
}

export async function bumpUsage(db: Db, key: string) {
  await db.run(
    `INSERT INTO usage (key, day, count) VALUES (?, ?, 1)
     ON CONFLICT (key, day) DO UPDATE SET count = usage.count + 1`,
    [key, todayUtc()]
  );
}

export async function recordConversion(db: Db, userId: string, slug: string, fileName: string, size: number) {
  await db.run(
    'INSERT INTO conversions (id, user_id, tool_slug, file_name, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [newId(), userId, slug.slice(0, 80), fileName.slice(0, 255), Math.max(0, Math.round(size)), Date.now()]
  );
}

export async function buildAccountState(req: Request) {
  const db = await getDb();
  const id = req.pdfgo!;
  const used = await getUsageToday(db, id.usageKey);
  const base = {
    user: id.user ? publicUser(id.user) : null,
    tier: id.tier,
    policy: id.policy,
    usage: { today: used, limit: id.policy.dailyLimit },
  };
  if (!id.user) return { ...base, subscription: null, payments: [], history: [] };

  const sub = id.subscription;
  const payments = await db.all(
    'SELECT id, provider, amount, currency, status, cycle, created_at FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 10',
    [id.user.id]
  );
  const history = await db.all(
    'SELECT id, tool_slug, file_name, size_bytes, created_at FROM conversions WHERE user_id = ? ORDER BY created_at DESC LIMIT 8',
    [id.user.id]
  );
  return {
    ...base,
    subscription: sub
      ? {
          provider: sub.provider,
          cycle: sub.cycle,
          status: sub.status,
          active: subscriptionIsActive(sub),
          currentPeriodEnd: sub.current_period_end,
          cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
        }
      : null,
    payments,
    history,
  };
}

// ---------- routes ----------
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { detail: 'Too many attempts. Please wait a few minutes and try again.', code: 'rate_limited' },
});

export function createAuthRouter(): express.Router {
  const r = express.Router();
  r.use(sameOriginOnly);

  r.get('/me', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await buildAccountState(req));
    } catch (e) {
      next(e);
    }
  });

  r.post('/register', authLimiter, async (req, res, next) => {
    try {
      const v = validateCredentials(req.body?.email, req.body?.password);
      if (typeof v === 'string') {
        res.status(400).json({ detail: 'Invalid email or password format.', code: v });
        return;
      }
      const name = String(req.body?.name || '').trim().slice(0, 100) || v.email.split('@')[0];
      const db = await getDb();
      const exists = await db.get('SELECT id FROM users WHERE email = ?', [v.email]);
      if (exists) {
        res.status(409).json({ detail: 'This email is already registered.', code: 'email_taken' });
        return;
      }
      const id = newId();
      try {
        await db.run(
          'INSERT INTO users (id, email, name, password_hash, role, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [id, v.email, name, await hashPassword(v.password), isAdminEmail(v.email) ? 'admin' : 'user', Date.now(), Date.now()]
        );
      } catch {
        // unique-constraint race with a concurrent registration
        res.status(409).json({ detail: 'This email is already registered.', code: 'email_taken' });
        return;
      }
      await createSession(db, req, res, id);
      req.pdfgo = undefined;
      await attachIdentityFor(req, id);
      res.status(201).json(await buildAccountState(req));
    } catch (e) {
      next(e);
    }
  });

  r.post('/login', authLimiter, async (req, res, next) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const db = await getDb();
      const row = email && password.length <= 128
        ? await db.get<AuthUser & { password_hash: string }>(
            'SELECT id, email, name, role, password_hash FROM users WHERE email = ?',
            [email]
          )
        : undefined;
      const ok = await verifyPassword(password.slice(0, 128), row?.password_hash ?? (await DUMMY_HASH_PROMISE));
      if (!row || !ok) {
        res.status(401).json({ detail: 'Invalid email or password.', code: 'invalid_credentials' });
        return;
      }
      if (isAdminEmail(row.email) && row.role !== 'admin') {
        await db.run('UPDATE users SET role = ? WHERE id = ?', ['admin', row.id]);
      }
      await db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [Date.now(), row.id]);
      // rotate: drop the old session for this browser, start a fresh one
      const old = parseCookies(req.headers.cookie)[COOKIE_NAME];
      if (old) await db.run('DELETE FROM sessions WHERE id_hash = ?', [sha256(old)]);
      await createSession(db, req, res, row.id);
      await attachIdentityFor(req, row.id);
      res.json(await buildAccountState(req));
    } catch (e) {
      next(e);
    }
  });

  r.post('/logout', async (req, res, next) => {
    try {
      const db = await getDb();
      const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
      if (token) await db.run('DELETE FROM sessions WHERE id_hash = ?', [sha256(token)]);
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });

  r.post('/change-password', authLimiter, requireUser, async (req, res, next) => {
    try {
      const db = await getDb();
      const user = req.pdfgo!.user!;
      const current = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword.slice(0, 128) : '';
      const next_ = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      if (next_.length < 8 || next_.length > 128) {
        res.status(400).json({ detail: 'New password must be 8–128 characters.', code: 'weak_password' });
        return;
      }
      const row = await db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', [user.id]);
      if (!row || !(await verifyPassword(current, row.password_hash))) {
        res.status(401).json({ detail: 'Current password is incorrect.', code: 'invalid_credentials' });
        return;
      }
      await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [await hashPassword(next_), user.id]);
      // sign out every other device
      await db.run('DELETE FROM sessions WHERE user_id = ? AND id_hash <> ?', [user.id, req.pdfgo!.sessionHash ?? '']);
      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });

  r.delete('/history', requireUser, async (req, res, next) => {
    try {
      const db = await getDb();
      await db.run('DELETE FROM conversions WHERE user_id = ?', [req.pdfgo!.user!.id]);
      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });

  return r;
}

/** Re-resolve identity for a user id right after login/registration so the response reflects the new session. */
async function attachIdentityFor(req: Request, userId: string) {
  const db = await getDb();
  const u = await db.get<AuthUser>('SELECT id, email, name, role FROM users WHERE id = ?', [userId]);
  if (!u) return;
  const { tier, subscription } = await resolveTier(db, u);
  req.pdfgo = { user: u, tier, policy: TIER_POLICIES[tier], usageKey: `u:${u.id}`, subscription };
}
