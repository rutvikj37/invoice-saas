import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireAuth, requireCompany } from '../middleware/auth.js';
import { answerAssistantQuery } from '../services/assistantService.js';
import { recordAiUsage } from '../services/aiTelemetryService.js';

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

router.post('/assistant', async (req, res, next) => {
  try {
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

export default router;
