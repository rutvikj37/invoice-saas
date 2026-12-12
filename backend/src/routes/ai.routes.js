import { Router } from 'express';
import multer from 'multer';
import { query } from '../db/pool.js';
import { requireAuth, requireCompany, requirePermission } from '../middleware/auth.js';
import { answerAssistantQuery } from '../services/assistantService.js';
import { recordAiUsage } from '../services/aiTelemetryService.js';
import { runAgent } from '../services/aiAgentService.js';
import { quickAnswer } from '../services/aiQuickAnswer.js';
import { aiBranchContext, aiScopeSql, resolveAiScope } from '../services/aiBranchScope.js';
import { env } from '../config/env.js';
import { SALES_DOC_SQL } from '../services/docTypes.js';
import { todayIST } from '../services/financialYearService.js';

const router = Router();
router.use(requireAuth, requireCompany);

router.get('/usage', async (req, res, next) => {
  try {
    const sub = req.subscription;
    const isExpired = !sub || sub.status !== 'ACTIVE' || (sub.expires_at && new Date(sub.expires_at) < new Date());
    const creditsTotal = sub ? Number(sub.ai_credits_total || 0) : 0;
    const creditsUsed = sub ? Number(sub.ai_credits_used || 0) : 0;
    const recentScans = await query(
      `SELECT id, file_name, page_count, credits_used, status, created_at
       FROM ai_bill_scans WHERE company_id = ? ORDER BY id DESC LIMIT 15`,
      [req.company.id]
    );
    res.json({
      planName: sub?.plan_name || 'No Active Plan',
      status: isExpired ? 'EXPIRED' : sub.status,
      isExpired,
      expiresAt: sub?.expires_at || null,
      creditsTotal,
      creditsUsed,
      creditsRemaining: isExpired ? 0 : Math.max(0, creditsTotal - creditsUsed),
      recentScans,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/assistant', requirePermission('reports.view'), async (req, res, next) => {
  try {
    // This older endpoint answers for the whole company only.
    if (!(await aiBranchContext(req)).all) return res.status(403).json({ error: 'Use the AI chat: it answers for your branches.' });
    const prompt = String(req.body.prompt || '').trim();
    if (!prompt) return res.status(400).json({ error: 'Prompt is required.' });
    const { _meta, ...result } = await answerAssistantQuery({ company: req.company, prompt });
    await recordAiUsage({
      companyId: req.company.id,
      userId: req.user.id,
      requestType: 'ASSISTANT',
      provider: _meta?.provider || 'ledger',
      modelId: _meta?.modelId || null,
      creditsUsed: 0,
      totalTokens: _meta?.totalTokens || 0,
      status: 'SUCCESS',
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// AI Invoice Draft helper (parses natural language line items against company items/parties)
router.post('/draft-invoice', async (req, res, next) => {
  try {
    const text = String(req.body.text || '').trim();
    if (!text) return res.status(400).json({ error: 'Instruction text is required.' });

    const parties = await query(`SELECT * FROM parties WHERE company_id = ? AND type IN ('CUSTOMER','BOTH')`, [req.company.id]);
    const items = await query(`SELECT * FROM items WHERE company_id = ?`, [req.company.id]);

    const lower = text.toLowerCase();
    const matchedParty = parties.find((p) => lower.includes(p.name.split(' ')[0].toLowerCase())) || parties[0] || null;
    const matchedItem = items.find((it) => lower.includes(it.name.split(' ')[0].toLowerCase())) || items[0] || null;

    const qtyMatch = text.match(/(\d+)\s*(nos|pcs|kg|units|set|visits)?/i);
    const qty = qtyMatch ? Number(qtyMatch[1]) : 1;

    res.json({
      partyId: matchedParty?.id || '',
      partyName: matchedParty?.name || '',
      placeOfSupplyCode: matchedParty?.state_code || req.company.state_code,
      items: matchedItem
        ? [
            {
              itemId: matchedItem.id,
              itemName: matchedItem.name,
              hsnSac: matchedItem.hsn_sac,
              qty,
              unit: matchedItem.unit,
              rate: Number(matchedItem.sale_price),
              discountPct: 0,
              gstRate: Number(matchedItem.gst_rate),
            },
          ]
        : [],
      note: 'Draft prepared from your catalog. Review quantities, HSN, and GST before finalizing.',
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- TechX AI assistant (chat + confirm)
const AGENT_DAILY_MESSAGES = Number(process.env.AI_AGENT_DAILY_MESSAGES || 60);
const AGENT_ACTION_CREDITS = 1;
// A single reply that needs a lot of AI work (long chats, many lookups) uses 1 credit.
const AGENT_LARGE_REPLY_TOKENS = Number(process.env.AI_AGENT_LARGE_REPLY_TOKENS || 15000);

function creditsLeft(sub) {
  if (!sub || sub.status !== 'ACTIVE' || (sub.expires_at && new Date(sub.expires_at) < new Date())) return 0;
  return Math.max(0, Number(sub.ai_credits_total || 0) - Number(sub.ai_credits_used || 0));
}

const ACTION_LINK = {
  INVOICE: (r) => (r?.invoice?.id ? `/sales/${r.invoice.id}` : '/sales/invoices'),
  PAYMENT: () => '/payments',
  EXPENSE: () => '/expenses',
  PARTY: () => '/parties',
  ITEM: () => '/items',
  STOCK: () => '/items/adjustments',
};

// Voice: audio recorded in the browser → text. The model detects the language itself
// (Gujarati, Hindi, English or a mix), so users never pick one.
const voiceUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
const voiceCount = new Map(); // companyId:day -> count (simple abuse guard)
const VOICE_DAILY_LIMIT = Number(process.env.AI_VOICE_DAILY_LIMIT || 150);
// Credits per voice message (speech → text). Set AI_VOICE_CREDITS=0 to make voice free again.
const VOICE_CREDITS = Math.max(0, Number(process.env.AI_VOICE_CREDITS ?? 1));
router.post('/transcribe', voiceUpload.single('audio'), async (req, res, next) => {
  try {
    if (!env.openaiApiKey) return res.status(503).json({ error: 'Voice is not available right now.' });
    if (!req.file?.buffer?.length) return res.status(400).json({ error: 'No audio received.' });
    const k = `${req.company.id}:${todayIST()}`;
    const used = voiceCount.get(k) || 0;
    if (used >= VOICE_DAILY_LIMIT) return res.status(429).json({ error: 'Daily voice limit reached. Please type your message.' });
    const sub = req.subscription;
    if (VOICE_CREDITS > 0 && creditsLeft(sub) < VOICE_CREDITS) {
      return res.status(402).json({ error: 'No AI credits left for voice. Type your message, or buy a top-up under Billing.', creditsRemaining: creditsLeft(sub) });
    }
    voiceCount.set(k, used + 1);
    const fd = new FormData();
    const type = req.file.mimetype || 'audio/webm';
    const ext = type.includes('mp4') ? 'mp4' : type.includes('ogg') ? 'ogg' : type.includes('wav') ? 'wav' : 'webm';
    fd.append('file', new Blob([req.file.buffer], { type }), `voice.${ext}`);
    fd.append('model', process.env.AI_TRANSCRIBE_MODEL || 'gpt-4o-mini-transcribe');
    fd.append('prompt', 'Indian small business owner talking about invoices, GST, payments, expenses, stock and customers. May speak Gujarati, Hindi, Marathi, English or a mix. Amounts in rupees.');
    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${env.openaiApiKey}` }, body: fd });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      await recordAiUsage({ companyId: req.company.id, userId: req.user.id, requestType: 'VOICE', provider: 'openai', status: 'FAILED' });
      return res.status(502).json({ error: 'Could not understand the audio. Please try again. No credit was used.' });
    }
    const text = String(j.text || '').trim();
    // Charged only when something was understood; the update refuses to go past the plan's credits.
    let charged = 0;
    if (text && VOICE_CREDITS > 0 && sub?.id) {
      const upd = await query(
        `UPDATE subscriptions SET ai_credits_used = ai_credits_used + ? WHERE id = ? AND ai_credits_used + ? <= ai_credits_total`,
        [VOICE_CREDITS, sub.id, VOICE_CREDITS]
      );
      if (upd.affectedRows) charged = VOICE_CREDITS;
    }
    await recordAiUsage({ companyId: req.company.id, userId: req.user.id, requestType: 'VOICE', provider: 'openai', modelId: process.env.AI_TRANSCRIBE_MODEL || 'gpt-4o-mini-transcribe', creditsUsed: charged });
    res.json({ text, creditsUsed: charged, creditsRemaining: Math.max(0, creditsLeft(sub) - charged) });
  } catch (err) {
    next(err);
  }
});

router.post('/agent/chat', async (req, res, next) => {
  try {
    const history = Array.isArray(req.body?.history) ? req.body.history : [];
    if (!history.length || !String(history[history.length - 1]?.text || '').trim()) return res.status(400).json({ error: 'Type a message.' });
    const [{ cnt }] = await query(
      `SELECT COUNT(*) AS cnt FROM ai_usage_logs WHERE company_id = ? AND request_type = 'AGENT_CHAT' AND provider <> 'ledger' AND created_at >= CURDATE()`,
      [req.company.id]
    );
    if (Number(cnt) >= AGENT_DAILY_MESSAGES) {
      return res.status(429).json({ error: `Daily limit of ${AGENT_DAILY_MESSAGES} AI messages reached. It resets at midnight.` });
    }
    // Database first: questions the rules can answer exactly never reach the AI.
    const canViewReports = (req.company.permissions || []).includes('reports.view');
    const branch = await aiBranchContext(req);
    // Quick answers are company-wide: use them only when the whole company is in view and no branch is named.
    const lastText = String(history[history.length - 1]?.text || '').toLowerCase();
    const namesBranch = branch.multi && branch.branches.some((b) => lastText.includes(b.name.toLowerCase()) || ((c) => c.length >= 2 && new RegExp(`\\b${c}\\b`).test(lastText))(String(b.code || '').toLowerCase().replace(/[^a-z0-9]/g, '')));
    const wholeCompany = branch.all && !branch.active && !namesBranch && !/\bbranch/.test(lastText);
    const quick = canViewReports && wholeCompany ? await quickAnswer({ company: req.company, history }).catch(() => null) : null;
    if (quick) {
      await recordAiUsage({ companyId: req.company.id, userId: req.user.id, requestType: 'AGENT_CHAT', provider: 'ledger', totalTokens: 0, creditsUsed: 0 });
      return res.json({ reply: quick.reply, records: quick.records, reminders: quick.reminders || null, actions: [], source: 'database', creditsRemaining: creditsLeft(req.subscription), creditsPerAction: AGENT_ACTION_CREDITS });
    }
    let out;
    try {
      out = await runAgent({ company: req.company, user: req.user, history, branch });
    } catch (err) {
      await recordAiUsage({ companyId: req.company.id, userId: req.user.id, requestType: 'AGENT_CHAT', status: 'FAILED' });
      throw err;
    }
    const sub = req.subscription;
    let chatCredits = 0;
    if (out.tokens > AGENT_LARGE_REPLY_TOKENS && sub?.id && creditsLeft(sub) >= 1) {
      const upd = await query(`UPDATE subscriptions SET ai_credits_used = ai_credits_used + 1 WHERE id = ? AND ai_credits_used + 1 <= ai_credits_total`, [sub.id]);
      if (upd.affectedRows) chatCredits = 1;
    }
    await recordAiUsage({ companyId: req.company.id, userId: req.user.id, requestType: 'AGENT_CHAT', provider: out.provider, modelId: out.modelId, totalTokens: out.tokens, creditsUsed: chatCredits });
    res.json({ reply: out.reply, actions: out.actions, reminders: out.reminders || null, creditsRemaining: Math.max(0, creditsLeft(sub) - chatCredits), creditsPerAction: AGENT_ACTION_CREDITS });
  } catch (err) {
    next(err);
  }
});

// Expenses and payments saved from chat can be undone for a short while (credit refunded).
const UNDO_WINDOW_MS = 2 * 60 * 1000;
const UNDO = {
  EXPENSE: (r) => (r?.expense?.id ? `/expenses/${r.expense.id}` : null),
  PAYMENT: (r) => (r?.paymentId ? `/payments/${r.paymentId}` : null),
};

router.post('/agent/actions/:id/undo', async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM ai_agent_actions WHERE id = ? AND company_id = ? AND user_id = ?`, [req.params.id, req.company.id, req.user.id]);
    const action = rows[0];
    if (!action || action.status !== 'DONE') return res.status(409).json({ error: 'Nothing to undo.' });
    if (Date.now() - new Date(action.done_at).getTime() > UNDO_WINDOW_MS) return res.status(410).json({ error: 'Too late to undo here. Delete it from its page instead.' });
    const result = typeof action.result_json === 'string' ? JSON.parse(action.result_json) : action.result_json;
    const path = UNDO[action.action_type]?.(result);
    if (!path) return res.status(409).json({ error: 'This cannot be undone here.' });
    const lock = await query(`UPDATE ai_agent_actions SET status = 'UNDONE' WHERE id = ? AND status = 'DONE'`, [action.id]);
    if (!lock.affectedRows) return res.status(409).json({ error: 'Already undone.' });
    const r = await fetch(`http://127.0.0.1:${env.port}/api${path}`, {
      method: 'DELETE',
      headers: { Authorization: req.headers.authorization, 'x-company-id': String(req.company.id) },
    });
    if (!r.ok) {
      await query(`UPDATE ai_agent_actions SET status = 'DONE' WHERE id = ?`, [action.id]);
      const j = await r.json().catch(() => ({}));
      return res.status(502).json({ error: j.error || 'Could not undo.' });
    }
    const sub = req.subscription;
    if (sub?.id) await query(`UPDATE subscriptions SET ai_credits_used = GREATEST(0, ai_credits_used - ?) WHERE id = ?`, [AGENT_ACTION_CREDITS, sub.id]);
    res.json({ success: true, creditsRemaining: creditsLeft(sub) + AGENT_ACTION_CREDITS });
  } catch (err) {
    next(err);
  }
});

/** Morning summary for the chat: yesterday's sales and receipts, today's dues, low stock. Database only. */
router.get('/agent/summary', async (req, res, next) => {
  try {
    const cid = req.company.id;
    const bctx = await aiBranchContext(req);
    const scope = resolveAiScope(bctx);
    const bs = (col) => aiScopeSql(scope, col, bctx.hoId);
    const [y] = await query(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(grand_total), 0) AS amt FROM sales_invoices
       WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL}) AND invoice_date = DATE_SUB(?, INTERVAL 1 DAY)${bs('branch_id')}`,
      [cid, todayIST()]
    );
    const [rec] = await query(
      `SELECT COALESCE(SUM(amount), 0) AS amt FROM payments WHERE company_id = ? AND direction = 'INCOMING' AND payment_date = DATE_SUB(?, INTERVAL 1 DAY)${bs('branch_id')}`,
      [cid, todayIST()]
    );
    const [due] = await query(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(balance_due), 0) AS amt FROM sales_invoices
       WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL}) AND balance_due > 0 AND COALESCE(due_date, invoice_date) <= ?${bs('branch_id')}`,
      [cid, todayIST()]
    );
    const low = await query(
      `SELECT name, stock_qty, unit FROM items WHERE company_id = ? AND item_type = 'GOODS' AND low_stock_alert > 0 AND stock_qty <= low_stock_alert ORDER BY stock_qty LIMIT 5`,
      [cid]
    );
    const inr = (v) => `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
    const lines = [
      ...(scope.label && scope.label !== 'All branches' ? [`${scope.label}:`] : []),
      `Yesterday: ${y.cnt} invoice(s), ${inr(y.amt)} sales · ${inr(rec.amt)} received.`,
      Number(due.cnt) ? `Due now: ${inr(due.amt)} across ${due.cnt} invoice(s). Ask "send payment reminders" to follow up.` : 'No customer dues pending today.',
      low.length ? `Low stock: ${low.map((l) => `${l.name} (${Number(l.stock_qty)} ${l.unit || ''})`.trim()).join(', ')}.` : '',
    ].filter(Boolean);
    res.json({ date: todayIST(), summary: lines.join('\n') });
  } catch (err) {
    next(err);
  }
});

router.post('/agent/actions/:id/confirm', async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM ai_agent_actions WHERE id = ? AND company_id = ? AND user_id = ?`, [req.params.id, req.company.id, req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'This suggestion was not found.' });
    const action = rows[0];
    if (action.status !== 'PENDING') return res.status(409).json({ error: `This suggestion was already ${action.status.toLowerCase()}.` });
    if (Date.now() - new Date(action.created_at).getTime() > 24 * 3600 * 1000) return res.status(410).json({ error: 'This suggestion expired. Ask again.' });
    const sub = req.subscription;
    if (creditsLeft(sub) < AGENT_ACTION_CREDITS) return res.status(402).json({ error: 'No AI credits left. Buy a top-up under Billing.' });
    const lock = await query(`UPDATE ai_agent_actions SET status = 'RUNNING' WHERE id = ? AND status = 'PENDING'`, [action.id]);
    if (!lock.affectedRows) return res.status(409).json({ error: 'This suggestion is already being saved.' });

    // Replay through our own API with the user's credentials so every normal rule applies.
    const payload = typeof action.payload_json === 'string' ? JSON.parse(action.payload_json) : action.payload_json;
    let result = {};
    let status = 500;
    try {
      if (action.action_type === 'INVOICE' && payload.docType) {
        const nx = await fetch(`http://127.0.0.1:${env.port}/api/sales/next-number?docType=${payload.docType}&date=${payload.invoiceDate}${payload.branchId ? `&branchId=${Number(payload.branchId)}` : ''}`, {
          headers: { Authorization: req.headers.authorization, 'x-company-id': String(req.company.id) },
        }).then((r) => r.json()).catch(() => ({}));
        if (nx.invoiceNumber) payload.invoiceNumber = nx.invoiceNumber;
      }
      if (action.action_type === 'INVOICE' && payload.newParty) {
        // Customer named in chat but not saved yet: reuse if added since, else create.
        const existing = await query(`SELECT id FROM parties WHERE company_id = ? AND LOWER(name) = LOWER(?) LIMIT 1`, [req.company.id, payload.newParty.name]);
        if (existing.length) payload.partyId = existing[0].id;
        else {
          const pr = await fetch(`http://127.0.0.1:${env.port}/api/parties`, {
            method: 'POST',
            headers: { Authorization: req.headers.authorization, 'x-company-id': String(req.company.id), 'Content-Type': 'application/json' },
            body: JSON.stringify(payload.newParty),
          });
          const pj = await pr.json().catch(() => ({}));
          if (!pr.ok || !pj.party?.id) throw new Error(pj.error || 'Could not add the customer.');
          payload.partyId = pj.party.id;
        }
        delete payload.newParty;
      }
      const r = await fetch(`http://127.0.0.1:${env.port}/api${action.endpoint}`, {
        method: action.method,
        headers: { Authorization: req.headers.authorization, 'x-company-id': String(req.company.id), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      status = r.status;
      result = await r.json().catch(() => ({}));
    } catch (err) {
      result = { error: err.message };
    }
    if (status >= 300) {
      await query(`UPDATE ai_agent_actions SET status = 'FAILED', result_json = ?, done_at = NOW() WHERE id = ?`, [JSON.stringify(result || {}), action.id]);
      return res.status(status >= 400 && status < 500 ? status : 502).json({ error: result?.error || 'Could not save this.' });
    }
    await query(`UPDATE ai_agent_actions SET status = 'DONE', result_json = ?, done_at = NOW() WHERE id = ?`, [JSON.stringify(result || {}), action.id]);
    if (sub?.id) await query(`UPDATE subscriptions SET ai_credits_used = LEAST(ai_credits_total, ai_credits_used + ?) WHERE id = ?`, [AGENT_ACTION_CREDITS, sub.id]);
    await recordAiUsage({ companyId: req.company.id, userId: req.user.id, requestType: 'AGENT_ACTION', provider: 'ledger', creditsUsed: AGENT_ACTION_CREDITS });
    res.json({ success: true, link: (ACTION_LINK[action.action_type] || (() => null))(result), undoable: Boolean(UNDO[action.action_type]?.(result)), creditsRemaining: Math.max(0, creditsLeft(sub) - AGENT_ACTION_CREDITS) });
  } catch (err) {
    next(err);
  }
});

router.post('/agent/actions/:id/cancel', async (req, res, next) => {
  try {
    await query(`UPDATE ai_agent_actions SET status = 'CANCELLED', done_at = NOW() WHERE id = ? AND company_id = ? AND user_id = ? AND status = 'PENDING'`, [req.params.id, req.company.id, req.user.id]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
