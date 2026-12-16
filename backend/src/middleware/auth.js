import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { effectiveRole, hasPermission, permissionsFor } from '../services/permissions.js';
import { autoRolloverIfDue } from '../services/financialYearService.js';

/** sid ties the token to a user_sessions row, so revoking that row (or a password change) ends it. */
export function signToken(user, sid) {
  if (!sid) throw new Error('signToken needs a session id');
  return jwt.sign(
    { userId: user.id, email: user.email, role: user.role, sid },
    env.jwtSecret,
    { expiresIn: '7d' }
  );
}

/** All companies a user can open: ones they own plus ACTIVE memberships. */
export async function loadAccessibleCompanies(userId) {
  return query(
    `SELECT c.*, cu.role AS company_role
     FROM companies c
     LEFT JOIN company_users cu ON cu.company_id = c.id AND cu.user_id = ? AND cu.status = 'ACTIVE'
     WHERE c.owner_user_id = ? OR cu.user_id IS NOT NULL
     ORDER BY c.id ASC`,
    [userId, userId]
  );
}

/** Picks the requested company if accessible, otherwise the first one. */
export async function resolveCompany(user, requestedCompanyId) {
  const companies = await loadAccessibleCompanies(user.id);
  const wanted = Number(requestedCompanyId || 0);
  const company = (wanted && companies.find((c) => Number(c.id) === wanted)) || companies[0] || null;
  if (company) {
    company.effective_role = effectiveRole(user, company);
    company.permissions = permissionsFor(company.effective_role);
  }
  return { company, companies };
}

/**
 * The subscription that governs a workspace belongs to the company owner,
 * so invited team members inherit the owner's plan.
 */
export async function loadGoverningSubscription(user, company) {
  const ownerId = company?.owner_user_id || user.id;
  const subs = await query(`SELECT * FROM subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1`, [ownerId]);
  let sub = subs[0] || null;
  if (sub && sub.status === 'ACTIVE' && sub.expires_at && new Date(sub.expires_at) < new Date()) {
    await query(`UPDATE subscriptions SET status = 'EXPIRED' WHERE id = ?`, [sub.id]).catch(() => {});
    sub = { ...sub, status: 'EXPIRED' };
  }
  return sub;
}

export async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const decoded = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
    // Tokens from before sessions were enforced carry no sid: they must sign in again.
    const sessions = decoded.sid
      ? await query(`SELECT id, is_revoked FROM user_sessions WHERE id = ? AND user_id = ? LIMIT 1`, [decoded.sid, decoded.userId])
      : [];
    if (!sessions.length || sessions[0].is_revoked) {
      return res.status(401).json({ error: 'Your session has ended. Please sign in again.', code: 'SESSION_REVOKED' });
    }
    req.sessionId = sessions[0].id;
    query(`UPDATE user_sessions SET last_active_at = NOW() WHERE id = ? AND last_active_at < NOW() - INTERVAL 5 MINUTE`, [req.sessionId]).catch(() => {});
    const users = await query(
      `SELECT id, email, full_name, phone, role, is_active FROM users WHERE id = ? LIMIT 1`,
      [decoded.userId]
    );
    if (!users.length || !users[0].is_active) {
      return res.status(401).json({ error: 'User account is inactive or not found' });
    }
    req.user = users[0];

    const { company, companies } = await resolveCompany(req.user, req.headers['x-company-id']);
    // New financial year (1 April): move the company and restart {FY} number series.
    if (company) {
      await autoRolloverIfDue(company).catch((e) => console.error('[fy-rollover]', company.id, e.message));
    }
    req.company = company;
    req.companies = companies;
    req.companyRole = company?.effective_role || null;
    req.subscription = await loadGoverningSubscription(req.user, company);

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

/** Blocks the request unless the caller's role in the active company grants `perm`. */
export function requirePermission(perm) {
  return (req, res, next) => {
    if (req.user?.role === 'SUPER_ADMIN') return next();
    if (hasPermission(req.companyRole, perm)) return next();
    return res.status(403).json({
      error: `Your role (${req.companyRole || 'none'}) does not allow this action (${perm}). Ask the workspace owner for access.`,
      code: 'FORBIDDEN',
      permission: perm,
    });
  };
}

/** Applies a permission only to write methods (POST/PUT/PATCH/DELETE). */
export function requireWritePermission(perm) {
  const check = requirePermission(perm);
  return (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return check(req, res, next);
    next();
  };
}

/**
 * Record routers: creating and changing needs `perm`, deleting needs only
 * records.delete, so a role can delete records it may not create.
 */
export function requireRecordPermission(perm) {
  const write = requirePermission(perm);
  const remove = requirePermission('records.delete');
  return (req, res, next) => {
    if (req.method === 'DELETE') return remove(req, res, next);
    if (['POST', 'PUT', 'PATCH'].includes(req.method)) return write(req, res, next);
    next();
  };
}

export function requireSuperAdmin(req, res, next) {
  if (req.user?.role !== 'SUPER_ADMIN') {
    return res.status(403).json({ error: 'Platform administrator access required' });
  }
  next();
}
