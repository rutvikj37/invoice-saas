import { query } from '../db/pool.js';

export async function logAudit({ companyId, userId, actorName, entityType, entityId, action, details }) {
  try {
    await query(
      `INSERT INTO audit_logs (company_id, user_id, actor_name, entity_type, entity_id, action, details_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        companyId,
        userId || null,
        actorName || 'System',
        entityType,
        entityId ? String(entityId) : null,
        action,
        JSON.stringify(details || {}),
      ]
    );
  } catch (err) {
    console.error('[audit] failed to log:', err.message);
  }
}

export async function createNotification({ companyId, userId, category = 'SYSTEM', title, message, linkPath = null }) {
  try {
    await query(
      `INSERT INTO notifications (company_id, user_id, category, title, message, link_path)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [companyId, userId || null, category, title, message, linkPath]
    );
  } catch (err) {
    console.error('[notification] failed:', err.message);
  }
}
