import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { loadGoverningSubscription, requireAuth, resolveCompany, signToken } from '../middleware/auth.js';
import { verifyGoogleCredential } from './billing.routes.js';
import { getMailStatus, sendOtpEmail } from '../services/mailService.js';

const router = Router();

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

async function recordSession(userId, req) {
  const ua = req.headers['user-agent'] || 'Web Browser';
  const shortUa = ua.slice(0, 120);
  const ip = req.ip || req.socket?.remoteAddress || '127.0.0.1';
  await query(
    `INSERT INTO user_sessions (user_id, device_label, ip_address) VALUES (?, ?, ?)`,
    [userId, shortUa, ip]
  );
}

router.post('/password-login', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const users = await query(`SELECT * FROM users WHERE email = ? LIMIT 1`, [email]);
    if (!users.length) {
      return res.status(404).json({
        error: 'No active account found for this email. Purchase the annual plan to activate your account.',
        code: 'NO_SUBSCRIPTION',
      });
    }
    const u = users[0];
    if (!u.is_active) return res.status(403).json({ error: 'Account is disabled.' });
    if (!u.password_hash) {
      return res.status(400).json({ error: 'This account uses Google Sign-In or Email OTP.' });
    }
    const ok = await bcrypt.compare(password, u.password_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid email or password.' });

    await query(`UPDATE users SET last_login_at = NOW() WHERE id = ?`, [u.id]);
    await recordSession(u.id, req);
    const ctx = await loadUserContext(u.id);
    if (!ctx.subscription || ctx.subscription.status !== 'ACTIVE') {
      return res.status(402).json({ error: 'No active subscription found. Please complete payment first.' });
    }
    const token = signToken(ctx.user);
    res.json({ token, ...ctx });
  } catch (err) {
    next(err);
  }
});

router.post('/request-otp', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Please enter a valid work email address.' });
    }

    const users = await query(`SELECT id, email, full_name FROM users WHERE email = ? LIMIT 1`, [email]);
    if (!users.length) {
      return res.status(404).json({
        error: 'No active workspace found for this email. Purchase the annual plan to create your account.',
        code: 'NO_SUBSCRIPTION',
      });
    }

    const otp = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await query(`UPDATE users SET otp_code = ?, otp_expires_at = ? WHERE id = ?`, [otp, expiresAt, users[0].id]);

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
      message: emailSent
        ? `6-digit verification code emailed to ${email}`
        : `6-digit verification code generated for ${email}`,
      email,
      emailSent,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/verify-otp', async (req, res, next) => {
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
    if (!users.length) {
      return res.status(404).json({ error: 'Account not found.' });
    }
    const u = users[0];
    if (!u.is_active) {
      return res.status(403).json({ error: 'Account is disabled. Contact support.' });
    }

    const validOtp = u.otp_code && u.otp_code === otp && u.otp_expires_at && new Date(u.otp_expires_at) > new Date();
    if (!validOtp) {
      return res.status(400).json({ error: 'Invalid or expired OTP. Please check the code and try again.' });
    }

    await query(`UPDATE users SET otp_code = NULL, otp_expires_at = NULL, last_login_at = NOW() WHERE id = ?`, [u.id]);
    await recordSession(u.id, req);

    const ctx = await loadUserContext(u.id);
    const token = signToken(ctx.user);
    res.json({ token, ...ctx });
  } catch (err) {
    next(err);
  }
});

router.post('/reset-password', async (req, res, next) => {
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
    if (!users.length) {
      return res.status(404).json({ error: 'Account not found.' });
    }
    const u = users[0];
    if (!u.is_active) {
      return res.status(403).json({ error: 'Account is disabled. Contact support.' });
    }

    const validOtp = u.otp_code && u.otp_code === otp && u.otp_expires_at && new Date(u.otp_expires_at) > new Date();
    if (!validOtp) {
      return res.status(400).json({ error: 'Invalid or expired OTP code. Please request a fresh code.' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await query(
      `UPDATE users SET password_hash = ?, otp_code = NULL, otp_expires_at = NULL, last_login_at = NOW() WHERE id = ?`,
      [passwordHash, u.id]
    );
    await recordSession(u.id, req);

    const ctx = await loadUserContext(u.id);
    const token = signToken(ctx.user);
    res.json({ token, ...ctx, message: 'Password reset successfully.' });
  } catch (err) {
    next(err);
  }
});

router.post('/change-password', requireAuth, async (req, res, next) => {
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
    res.json({ success: true, message: 'Password updated successfully.' });
  } catch (err) {
    next(err);
  }
});

router.post('/google', async (req, res, next) => {
  try {
    const { credential } = req.body;
    const g = await verifyGoogleCredential(credential);

    const users = await query(`SELECT id, is_active FROM users WHERE email = ? LIMIT 1`, [g.email]);
    if (!users.length) {
      return res.status(404).json({
        error: 'No paid subscription found for this Google account. Purchase the ₹999/year plan first, then create your account with Google.',
        code: 'NO_SUBSCRIPTION',
      });
    }
    if (!users[0].is_active) {
      return res.status(403).json({ error: 'Account is disabled.' });
    }

    const userId = users[0].id;
    await query(
      `UPDATE users SET last_login_at = NOW(), google_id = COALESCE(google_id, ?), full_name = COALESCE(NULLIF(?, ''), full_name) WHERE id = ?`,
      [g.googleId, g.fullName, userId]
    );
    await recordSession(userId, req);

    const ctx = await loadUserContext(userId);
    const token = signToken(ctx.user);
    res.json({ token, ...ctx });
  } catch (err) {
    next(err);
  }
});

router.post('/admin-login', async (req, res, next) => {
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
    const ok = u.password_hash
      ? await bcrypt.compare(password, u.password_hash)
      : env.nodeEnv !== 'production' && password === 'admin123';
    if (!ok) {
      return res.status(401).json({ error: 'Invalid operator password.' });
    }
    await query(`UPDATE users SET last_login_at = NOW() WHERE id = ?`, [u.id]);
    await recordSession(u.id, req);
    const ctx = await loadUserContext(u.id);
    const token = signToken(ctx.user);
    res.json({ token, ...ctx });
  } catch (err) {
    next(err);
  }
});

router.post('/reset-password', async (req, res, next) => {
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
    if (!users.length) {
      return res.status(404).json({ error: 'Account not found.' });
    }
    const u = users[0];
    if (!u.is_active) {
      return res.status(403).json({ error: 'Account is disabled. Contact support.' });
    }

    const validOtp = u.otp_code && u.otp_code === otp && u.otp_expires_at && new Date(u.otp_expires_at) > new Date();
    if (!validOtp) {
      return res.status(400).json({ error: 'Invalid or expired OTP code. Please request a fresh code.' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await query(
      `UPDATE users SET password_hash = ?, otp_code = NULL, otp_expires_at = NULL, last_login_at = NOW() WHERE id = ?`,
      [passwordHash, u.id]
    );
    await recordSession(u.id, req);

    const ctx = await loadUserContext(u.id);
    const token = signToken(ctx.user);
    res.json({ token, ...ctx, message: 'Password reset successfully.' });
  } catch (err) {
    next(err);
  }
});

router.post('/change-password', requireAuth, async (req, res, next) => {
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
    res.json({ success: true, message: 'Password updated successfully.' });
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
