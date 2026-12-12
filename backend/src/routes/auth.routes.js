import { Router } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { loadGoverningSubscription, requireAuth, resolveCompany, signToken } from '../middleware/auth.js';
import { getMailStatus, sendOtpEmail } from '../services/mailService.js';
import { authEmailLimiter, authIpLimiter, otpSendLimiter } from '../middleware/rateLimit.js';

const router = Router();

// Compared against when an email has no password, so a miss costs the same bcrypt work as a hit.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const OTP_SENT_MESSAGE = (email) => `If an account exists for ${email}, a 6-digit verification code has been sent to it.`;

export async function loadUserContext(userId, requestedCompanyId = null) {
  const users = await query(
    `SELECT id, email, full_name, phone, role, is_active, last_login_at, created_at FROM users WHERE id = ? LIMIT 1`,
    [userId]
  );
  const user = users[0] || null;
  if (!user) return null;

  const { company, companies } = await resolveCompany(user, requestedCompanyId);
  const subscription = await loadGoverningSubscription(user, company);
  return {
    user,
    subscription,
    company,
    companies: companies.map((c) => ({
      id: c.id,
      legal_name: c.legal_name,
      gstin: c.gstin,
      state_name: c.state_name,
      logo_url: c.logo_url,
      role: Number(c.owner_user_id) === Number(user.id) ? 'OWNER' : c.company_role || 'STAFF',
    })),
  };
}

/** Records a login and returns its id; the token carries it so the session can be revoked. */
export async function recordSession(userId, req) {
  const ua = req.headers['user-agent'] || 'Web Browser';
  const shortUa = ua.slice(0, 120);
  const ip = req.ip || req.socket?.remoteAddress || '127.0.0.1';
  const ins = await query(
    `INSERT INTO user_sessions (user_id, device_label, ip_address) VALUES (?, ?, ?)`,
    [userId, shortUa, ip]
  );
  return ins.insertId;
}

const MAX_OTP_ATTEMPTS = 5;
const hashOtp = (userId, otp) => crypto.createHmac('sha256', env.jwtSecret).update(`otp:${userId}:${otp}`).digest('hex');

/** Checks a code; each wrong guess counts, and the code is discarded after MAX_OTP_ATTEMPTS. */
async function checkOtp(u, otp) {
  if (!u || !u.otp_code || !u.otp_expires_at || new Date(u.otp_expires_at) <= new Date()) return false;
  const a = Buffer.from(hashOtp(u.id, otp));
  const b = Buffer.from(String(u.otp_code));
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  await query(
    `UPDATE users SET otp_attempts = otp_attempts + 1,
       otp_code = IF(otp_attempts >= ?, NULL, otp_code),
       otp_expires_at = IF(otp_attempts >= ?, NULL, otp_expires_at)
     WHERE id = ?`,
    [MAX_OTP_ATTEMPTS, MAX_OTP_ATTEMPTS, u.id]
  );
  return false;
}

router.post('/password-login', authIpLimiter, authEmailLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const users = await query(`SELECT * FROM users WHERE email = ? LIMIT 1`, [email]);
    const u = users[0];
    // Same answer (and similar timing) whether or not the email exists, so accounts can't be enumerated.
    const ok = await bcrypt.compare(password, u?.password_hash || DUMMY_HASH);
    if (!u || !u.password_hash || !ok) {
      return res.status(401).json({ error: 'Invalid email or password. If you signed up with Google or Email OTP, use that instead.' });
    }
    if (!u.is_active) return res.status(403).json({ error: 'Account is disabled.' });

    await query(`UPDATE users SET last_login_at = NOW() WHERE id = ?`, [u.id]);
    const sid = await recordSession(u.id, req);
    const ctx = await loadUserContext(u.id);
    if (!ctx.subscription || ctx.subscription.status !== 'ACTIVE') {
      return res.status(402).json({ error: 'No active subscription found. Please complete payment first.' });
    }
    const token = signToken(ctx.user, sid);
    res.json({ token, ...ctx });
  } catch (err) {
    next(err);
  }
});

router.post('/request-otp', authIpLimiter, otpSendLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Please enter a valid work email address.' });
    }

    const users = await query(`SELECT id, email, full_name FROM users WHERE email = ? LIMIT 1`, [email]);
    if (!users.length) {
      // Don't reveal whether the email is registered.
      return res.json({ message: OTP_SENT_MESSAGE(email), email, emailSent: true });
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await query(`UPDATE users SET otp_code = ?, otp_expires_at = ?, otp_attempts = 0 WHERE id = ?`, [hashOtp(users[0].id, otp), expiresAt, users[0].id]);

    const mailStatus = getMailStatus();
    let emailSent = false;
    if (mailStatus.configured) {
      await sendOtpEmail({ to: email, fullName: users[0].full_name, otp });
      emailSent = true;
    } else if (env.nodeEnv === 'production') {
      return res.status(503).json({
        error: 'Email delivery service is not configured yet. Use Password or Google Sign-In.',
      });
    } else {
      console.log(`[Auth OTP dev fallback] ${email} -> ${otp}`);
    }

    res.json({
      message: emailSent ? OTP_SENT_MESSAGE(email) : `6-digit verification code generated for ${email}`,
      email,
      emailSent,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/verify-otp', authIpLimiter, authEmailLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const otp = String(req.body.otp || '').trim();
    if (!email || !otp) {
      return res.status(400).json({ error: 'Email and 6-digit OTP are required.' });
    }

    const users = await query(
      `SELECT id, otp_code, otp_expires_at, is_active FROM users WHERE email = ? LIMIT 1`,
      [email]
    );
    const u = users[0];
    const validOtp = await checkOtp(u, otp);
    if (!validOtp) {
      return res.status(400).json({ error: 'Invalid or expired OTP. Please check the code and try again.' });
    }
    if (!u.is_active) {
      return res.status(403).json({ error: 'Account is disabled. Contact support.' });
    }

    await query(`UPDATE users SET otp_code = NULL, otp_expires_at = NULL, otp_attempts = 0, last_login_at = NOW() WHERE id = ?`, [u.id]);
    const sid = await recordSession(u.id, req);

    const ctx = await loadUserContext(u.id);
    const token = signToken(ctx.user, sid);
    res.json({ token, ...ctx });
  } catch (err) {
    next(err);
  }
});

router.post('/reset-password', authIpLimiter, authEmailLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const otp = String(req.body.otp || '').trim();
    const newPassword = String(req.body.newPassword || '');
    if (!email || !otp || newPassword.length < 6) {
      return res.status(400).json({ error: 'Valid email, 6-digit OTP, and a new password (min 6 characters) are required.' });
    }

    const users = await query(
      `SELECT id, otp_code, otp_expires_at, is_active FROM users WHERE email = ? LIMIT 1`,
      [email]
    );
    const u = users[0];
    const validOtp = await checkOtp(u, otp);
    if (!validOtp) {
      return res.status(400).json({ error: 'Invalid or expired OTP code. Please request a fresh code.' });
    }
    if (!u.is_active) {
      return res.status(403).json({ error: 'Account is disabled. Contact support.' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await query(
      `UPDATE users SET password_hash = ?, otp_code = NULL, otp_expires_at = NULL, otp_attempts = 0, last_login_at = NOW() WHERE id = ?`,
      [passwordHash, u.id]
    );
    // A reset means the old password may be known to someone else: sign out every device.
    await query(`UPDATE user_sessions SET is_revoked = 1 WHERE user_id = ?`, [u.id]);
    const sid = await recordSession(u.id, req);

    const ctx = await loadUserContext(u.id);
    const token = signToken(ctx.user, sid);
    res.json({ token, ...ctx, message: 'Password reset successfully.' });
  } catch (err) {
    next(err);
  }
});

router.post('/change-password', requireAuth, authIpLimiter, async (req, res, next) => {
  try {
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');
    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }

    const users = await query(`SELECT id, password_hash FROM users WHERE id = ? LIMIT 1`, [req.user.id]);
    if (!users.length) return res.status(404).json({ error: 'User not found.' });

    if (users[0].password_hash) {
      if (!currentPassword) {
        return res.status(400).json({ error: 'Current password is required.' });
      }
      const match = await bcrypt.compare(currentPassword, users[0].password_hash);
      if (!match) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await query(`UPDATE users SET password_hash = ? WHERE id = ?`, [passwordHash, req.user.id]);
    // Keep this device signed in; sign out every other one.
    await query(`UPDATE user_sessions SET is_revoked = 1 WHERE user_id = ? AND id <> ?`, [req.user.id, req.sessionId || 0]);
    res.json({ success: true, message: 'Password updated. Other devices have been signed out.' });
  } catch (err) {
    next(err);
  }
});

router.post('/admin-login', authIpLimiter, authEmailLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!email || !password) {
      return res.status(400).json({ error: 'Operator email and password are required.' });
    }
    const users = await query(`SELECT * FROM users WHERE email = ? AND role = 'SUPER_ADMIN' LIMIT 1`, [email]);
    if (!users.length) {
      return res.status(401).json({ error: 'Unauthorized operator credentials.' });
    }
    const u = users[0];
    // No built-in fallback password: an operator without a password hash cannot sign in.
    const ok = Boolean(u.password_hash) && (await bcrypt.compare(password, u.password_hash));
    if (!ok) {
      return res.status(401).json({ error: 'Invalid operator password.' });
    }
    await query(`UPDATE users SET last_login_at = NOW() WHERE id = ?`, [u.id]);
    const sid = await recordSession(u.id, req);
    const ctx = await loadUserContext(u.id);
    const token = signToken(ctx.user, sid);
    res.json({ token, ...ctx });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const ctx = await loadUserContext(req.user.id, req.headers['x-company-id']);
    res.json(ctx);
  } catch (err) {
    next(err);
  }
});

router.get('/sessions', requireAuth, async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT id, device_label, ip_address, is_revoked, last_active_at, created_at
       FROM user_sessions WHERE user_id = ? ORDER BY id DESC LIMIT 20`,
      [req.user.id]
    );
    res.json({ sessions: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/sessions/:id/revoke', requireAuth, async (req, res, next) => {
  try {
    await query(`UPDATE user_sessions SET is_revoked = 1 WHERE id = ? AND user_id = ?`, [req.params.id, req.user.id]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
