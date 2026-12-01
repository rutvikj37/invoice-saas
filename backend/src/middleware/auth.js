import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';

export function signToken(user) {
  return jwt.sign(
    { userId: user.id, email: user.email, role: user.role },
    env.jwtSecret,
    { expiresIn: '7d' }
  );
}

export async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const decoded = jwt.verify(token, env.jwtSecret);
    const users = await query(
      `SELECT id, email, full_name, phone, role, is_active FROM users WHERE id = ? LIMIT 1`,
      [decoded.userId]
    );
    if (!users.length || !users[0].is_active) {
      return res.status(401).json({ error: 'User account is inactive or not found' });
    }
    req.user = users[0];

    // Load active subscription
    const subs = await query(
      `SELECT * FROM subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1`,
      [req.user.id]
    );
    let sub = subs[0] || null;
    if (sub && sub.status === 'ACTIVE' && sub.expires_at && new Date(sub.expires_at) < new Date()) {
      await query(`UPDATE subscriptions SET status = 'EXPIRED' WHERE id = ?`, [sub.id]).catch(() => {});
      sub = { ...sub, status: 'EXPIRED' };
    }
    req.subscription = sub;

    // Load active company (either owned or member)
    const companies = await query(
      `SELECT c.*, cu.role AS company_role
       FROM companies c
       LEFT JOIN company_users cu ON cu.company_id = c.id AND cu.user_id = ?
       WHERE c.owner_user_id = ? OR cu.user_id = ?
       ORDER BY c.id ASC LIMIT 1`,
      [req.user.id, req.user.id, req.user.id]
    );
    req.company = companies[0] || null;

    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired session token' });
  }
}

export function requireCompany(req, res, next) {
  if (!req.company) {
    return res.status(400).json({ error: 'Company profile not configured. Please complete onboarding.' });
  }
  next();
}

export function requireActiveSubscription(req, res, next) {
  if (req.user?.role === 'SUPER_ADMIN') return next();
  const sub = req.subscription;
  const expired = !sub || sub.status !== 'ACTIVE' || (sub.expires_at && new Date(sub.expires_at) < new Date());
  if (expired) {
    return res.status(402).json({
      error: 'Your annual subscription has expired. Read-only mode is active — please renew your plan to create or edit records.',
      code: 'SUBSCRIPTION_EXPIRED',
    });
  }
  next();
}

export function requireSuperAdmin(req, res, next) {
  if (req.user?.role !== 'SUPER_ADMIN') {
    return res.status(403).json({ error: 'Platform administrator access required' });
  }
  next();
}
