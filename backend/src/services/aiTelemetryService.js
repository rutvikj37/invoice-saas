import { query } from '../db/pool.js';

/** Non-fatally records an AI API or Assistant request for daily & per-client operator telemetry. */
export async function recordAiUsage({
  companyId,
  userId = null,
  requestType,
  provider = 'ledger',
  modelId = null,
  creditsUsed = 0,
  totalTokens = 0,
  status = 'SUCCESS',
  sourceScanId = null,
}) {
  try {
    if (!companyId || !requestType) return;
    await query(
      `INSERT IGNORE INTO ai_usage_logs
         (company_id, user_id, request_type, provider, model_id, credits_used, total_tokens, status, source_scan_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        companyId,
        userId,
        requestType,
        provider || 'ledger',
        modelId ? String(modelId).slice(0, 80) : null,
        Math.max(0, Number(creditsUsed || 0)),
        Math.max(0, Number(totalTokens || 0)),
        status === 'FAILED' ? 'FAILED' : 'SUCCESS',
        sourceScanId,
      ]
    );
  } catch (err) {
    console.warn('[AI Telemetry] Log skipped:', err.message);
  }
}

// Approximate blended AI cost in ₹ per 1,000 tokens (input+output mix). Override with AI_COST_INR_PER_1K_<MODEL>.
const COST_SQL = `(CASE
  WHEN model_id LIKE 'gpt-4o-mini%' THEN ${Number(process.env.AI_COST_INR_PER_1K_GPT4O_MINI || 0.03)}
  WHEN model_id LIKE 'gpt-4o%' THEN ${Number(process.env.AI_COST_INR_PER_1K_GPT4O || 0.45)}
  WHEN model_id LIKE 'gemini%flash%' THEN ${Number(process.env.AI_COST_INR_PER_1K_GEMINI_FLASH || 0.06)}
  WHEN model_id LIKE 'gemini%' THEN ${Number(process.env.AI_COST_INR_PER_1K_GEMINI || 0.3)}
  ELSE ${Number(process.env.AI_COST_INR_PER_1K_DEFAULT || 0.3)} END) * total_tokens / 1000`;

/** Fetches platform-wide summary, per-day totals, and per-client AI request counts for Super Admin. */
export async function getAdminAiAnalytics(days = 30) {
  const lookbackDays = Math.min(90, Math.max(7, Number(days) || 30));

  const [summary] = await query(
    `SELECT
       COUNT(*) AS total_requests,
       SUM(CASE WHEN DATE(created_at) = CURDATE() THEN 1 ELSE 0 END) AS today_requests,
       SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) THEN 1 ELSE 0 END) AS last_7d_requests,
       SUM(CASE WHEN request_type = 'BILL_SCAN' THEN 1 ELSE 0 END) AS bill_scan_requests,
       SUM(CASE WHEN request_type = 'ASSISTANT' THEN 1 ELSE 0 END) AS assistant_requests,
       COALESCE(SUM(credits_used), 0) AS total_credits_used,
       COALESCE(SUM(total_tokens), 0) AS total_tokens,
       COUNT(DISTINCT CASE WHEN DATE(created_at) = CURDATE() THEN company_id END) AS active_clients_today,
       SUM(CASE WHEN request_type = 'AGENT_CHAT' THEN 1 ELSE 0 END) AS chat_messages,
       SUM(CASE WHEN request_type = 'AGENT_CHAT' AND provider = 'ledger' THEN 1 ELSE 0 END) AS chat_from_database,
       SUM(CASE WHEN request_type = 'AGENT_ACTION' THEN 1 ELSE 0 END) AS chat_actions,
       ROUND(COALESCE(SUM(${COST_SQL}), 0), 2) AS est_cost_inr,
       ROUND(COALESCE(SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) THEN ${COST_SQL} ELSE 0 END), 0), 2) AS est_cost_inr_30d
     FROM ai_usage_logs`
  );

  const dailyUsage = await query(
    `SELECT
       DATE_FORMAT(created_at, '%Y-%m-%d') AS day,
       COUNT(*) AS total_requests,
       SUM(CASE WHEN request_type = 'BILL_SCAN' THEN 1 ELSE 0 END) AS bill_scans,
       SUM(CASE WHEN request_type = 'ASSISTANT' THEN 1 ELSE 0 END) AS assistant_requests,
       COUNT(DISTINCT company_id) AS active_clients,
       COALESCE(SUM(credits_used), 0) AS credits_used,
       COALESCE(SUM(total_tokens), 0) AS total_tokens,
       SUM(CASE WHEN request_type = 'AGENT_CHAT' THEN 1 ELSE 0 END) AS chat_messages,
       ROUND(COALESCE(SUM(${COST_SQL}), 0), 2) AS est_cost_inr
     FROM ai_usage_logs
     WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
     GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
     ORDER BY day DESC`,
    [lookbackDays]
  );

  const clientUsage = await query(
    `SELECT
       c.id AS company_id,
       c.legal_name,
       c.gstin,
       u.email AS owner_email,
       s.plan_name,
       COALESCE(s.ai_credits_total, 0) AS ai_credits_total,
       COALESCE(s.ai_credits_used, 0) AS ai_credits_used,
       COUNT(l.id) AS total_requests,
       SUM(CASE WHEN l.id IS NOT NULL AND DATE(l.created_at) = CURDATE() THEN 1 ELSE 0 END) AS today_requests,
       SUM(CASE WHEN l.request_type = 'BILL_SCAN' THEN 1 ELSE 0 END) AS bill_scans,
       SUM(CASE WHEN l.request_type = 'ASSISTANT' THEN 1 ELSE 0 END) AS assistant_requests,
       COALESCE(SUM(l.total_tokens), 0) AS total_tokens,
       SUM(CASE WHEN l.request_type = 'AGENT_CHAT' THEN 1 ELSE 0 END) AS chat_messages,
       SUM(CASE WHEN l.request_type = 'AGENT_CHAT' AND l.provider = 'ledger' THEN 1 ELSE 0 END) AS chat_from_database,
       SUM(CASE WHEN l.request_type = 'AGENT_ACTION' THEN 1 ELSE 0 END) AS chat_actions,
       ROUND(COALESCE(SUM(${COST_SQL.replace(/model_id/g, 'l.model_id').replace(/total_tokens/g, 'l.total_tokens')}), 0), 2) AS est_cost_inr,
       MAX(l.created_at) AS last_request_at
     FROM companies c
     JOIN users u ON u.id = c.owner_user_id
     LEFT JOIN subscriptions s ON s.id = (
       SELECT s2.id FROM subscriptions s2 WHERE s2.user_id = u.id ORDER BY s2.id DESC LIMIT 1
     )
     LEFT JOIN ai_usage_logs l ON l.company_id = c.id
     GROUP BY c.id, c.legal_name, c.gstin, u.email, s.plan_name, s.ai_credits_total, s.ai_credits_used
     ORDER BY total_requests DESC, today_requests DESC, c.id DESC`
  );

  return { summary, dailyUsage, clientUsage };
}
