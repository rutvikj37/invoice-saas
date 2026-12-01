import { Router } from 'express';
import { SALES_DOC_SQL } from '../services/docTypes.js';
import { query } from '../db/pool.js';
import { requireAuth, requireCompany } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth, requireCompany);

router.get('/usage', async (req, res, next) => {
  try {
    const sub = req.subscription || {
      plan_name: 'Growth Annual Plan',
      ai_credits_total: 250,
      ai_credits_used: 0,
    };
    const recentScans = await query(
      `SELECT id, file_name, page_count, credits_used, status, created_at
       FROM ai_bill_scans WHERE company_id = ? ORDER BY id DESC LIMIT 15`,
      [req.company.id]
    );
    res.json({
      planName: sub.plan_name,
      creditsTotal: sub.ai_credits_total,
      creditsUsed: sub.ai_credits_used,
      creditsRemaining: Math.max(0, sub.ai_credits_total - sub.ai_credits_used),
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
    const q = prompt.toLowerCase();
    const cid = req.company.id;

    // Verified Tenant Ledger Query (strictly grounded in MySQL tenant records)
    if (q.includes('overdue') || q.includes('pending') || q.includes('receivable')) {
      const rows = await query(
        `SELECT si.id, si.invoice_number, si.due_date, si.balance_due, si.payment_status, p.name AS party_name
         FROM sales_invoices si JOIN parties p ON p.id = si.party_id
         WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.balance_due > 0
         ORDER BY si.due_date ASC LIMIT 10`,
        [cid]
      );
      const total = rows.reduce((a, r) => a + Number(r.balance_due || 0), 0);
      return res.json({
        badge: 'Verified Tenant Ledger Query',
        summary: rows.length
          ? `You have ${rows.length} customer invoice(s) with pending/overdue balances totaling ₹${total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}:`
          : 'Great news — you have zero pending or overdue customer invoices right now.',
        records: rows.map((r) => ({
          id: r.id,
          title: r.party_name,
          subtitle: `${r.invoice_number} · Due ${String(r.due_date).slice(0, 10)} · ${r.payment_status}`,
          amount: Number(r.balance_due),
          link: `/sales/${r.id}`,
        })),
      });
    }

    if (q.includes('purchase') || q.includes('vendor') || q.includes('bill')) {
      const rows = await query(
        `SELECT pb.id, pb.bill_number, pb.vendor_invoice_no, pb.bill_date, pb.grand_total, p.name AS vendor_name
         FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id
         WHERE pb.company_id = ? AND pb.status = 'APPROVED'
         ORDER BY pb.grand_total DESC LIMIT 8`,
        [cid]
      );
      const total = rows.reduce((a, r) => a + Number(r.grand_total || 0), 0);
      return res.json({
        badge: 'Verified Purchase Ledger Query',
        summary: `Approved purchase bills total ₹${total.toLocaleString('en-IN', { minimumFractionDigits: 2 })} across ${rows.length} bill(s):`,
        records: rows.map((r) => ({
          id: r.id,
          title: r.vendor_name,
          subtitle: `${r.bill_number} (${r.vendor_invoice_no}) · ${String(r.bill_date).slice(0, 10)}`,
          amount: Number(r.grand_total),
          link: `/purchases/bills`,
        })),
      });
    }

    if (q.includes('product') || q.includes('item') || q.includes('top')) {
      const rows = await query(
        `SELECT sii.item_name, sii.hsn_sac, SUM(sii.qty) AS total_qty, SUM(sii.line_total) AS total_rev
         FROM sales_invoice_items sii
         JOIN sales_invoices si ON si.id = sii.invoice_id
         WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL})
         GROUP BY sii.item_name, sii.hsn_sac
         ORDER BY total_rev DESC LIMIT 6`,
        [cid]
      );
      return res.json({
        badge: 'Verified Product Sales Query',
        summary: `Top-selling products and services by finalized revenue:`,
        records: rows.map((r, i) => ({
          id: i + 1,
          title: r.item_name,
          subtitle: `HSN/SAC ${r.hsn_sac || '—'} · Qty sold: ${r.total_qty}`,
          amount: Number(r.total_rev),
          link: `/items`,
        })),
      });
    }

    // Default: Sales & GST overview
    const [sales] = await query(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(taxable_total), 0) AS taxable, COALESCE(SUM(cgst_total + sgst_total + igst_total), 0) AS gst, COALESCE(SUM(grand_total), 0) AS total
       FROM sales_invoices WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL})`,
      [cid]
    );
    const [purch] = await query(
      `SELECT COALESCE(SUM(cgst_total + sgst_total + igst_total), 0) AS itc FROM purchase_bills WHERE company_id = ? AND status = 'APPROVED'`,
      [cid]
    );
    return res.json({
      badge: 'Verified Tenant Ledger Query',
      summary: `Across ${sales.cnt} finalized invoices, total sales are ₹${Number(sales.total).toLocaleString('en-IN', { minimumFractionDigits: 2 })} (Taxable: ₹${Number(sales.taxable).toLocaleString('en-IN', { minimumFractionDigits: 2 })}, Output GST: ₹${Number(sales.gst).toLocaleString('en-IN', { minimumFractionDigits: 2 })}). Input Tax Credit from approved purchases is ₹${Number(purch.itc).toLocaleString('en-IN', { minimumFractionDigits: 2 })}.`,
      records: [],
    });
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
