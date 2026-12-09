import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { SALES_DOC_SQL } from './docTypes.js';
import { resolveAiProvider } from './geminiInvoiceService.js';

const ASSISTANT_BADGE = 'TechX AI';

function inr(n) {
  return `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function ymd(d) {
  return d ? String(d).slice(0, 10) : '';
}

/** Detects requested date window ("today", "this month", "last month", "this year") from prompt. */
export function resolveDateFilter(prompt, column) {
  const q = String(prompt || '').toLowerCase();
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

  if (/\btoday\b/.test(q)) {
    const t = fmt(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate());
    return { label: 'today', sql: ` AND ${column} = ?`, params: [t] };
  }
  if (/\bthis month\b|\bcurrent month\b/.test(q)) {
    const start = fmt(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
    const end = fmt(now.getUTCFullYear(), now.getUTCMonth() + 1, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate());
    return { label: 'this month', sql: ` AND ${column} BETWEEN ? AND ?`, params: [start, end] };
  }
  if (/\blast month\b|\bprevious month\b/.test(q)) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const endD = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
    return {
      label: 'last month',
      sql: ` AND ${column} BETWEEN ? AND ?`,
      params: [fmt(d.getUTCFullYear(), d.getUTCMonth() + 1, 1), fmt(endD.getUTCFullYear(), endD.getUTCMonth() + 1, endD.getUTCDate())],
    };
  }
  if (/\bthis year\b|\bthis fy\b|\bfinancial year\b/.test(q)) {
    const fyStartYear = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
    return {
      label: `FY ${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`,
      sql: ` AND ${column} BETWEEN ? AND ?`,
      params: [`${fyStartYear}-04-01`, `${fyStartYear + 1}-03-31`],
    };
  }
  return { label: 'overall', sql: '', params: [] };
}

async function fetchTenantSnapshot(company) {
  const cid = company.id;
  const [[sales], [receivables], [purchases], [payables], [expenses], [payments], [partyCount], [itemStats], [openPos]] = await Promise.all([
    query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(taxable_total),0) AS taxable,
              COALESCE(SUM(cgst_total + sgst_total + igst_total),0) AS gst,
              COALESCE(SUM(grand_total),0) AS total, COALESCE(SUM(paid_amount),0) AS collected
       FROM sales_invoices WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL})`,
      [cid]
    ),
    query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(balance_due),0) AS balance
       FROM sales_invoices WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL}) AND balance_due > 0`,
      [cid]
    ),
    query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(taxable_total),0) AS taxable,
              COALESCE(SUM(cgst_total + sgst_total + igst_total),0) AS itc,
              COALESCE(SUM(grand_total),0) AS total
       FROM purchase_bills WHERE company_id = ? AND status = 'APPROVED'`,
      [cid]
    ),
    query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(balance_due),0) AS balance
       FROM purchase_bills WHERE company_id = ? AND status = 'APPROVED' AND balance_due > 0`,
      [cid]
    ),
    query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(taxable_amount),0) AS taxable,
              COALESCE(SUM(CASE WHEN itc_eligible = 1 THEN cgst_amount + sgst_amount + igst_amount ELSE 0 END),0) AS itc,
              COALESCE(SUM(total_amount),0) AS total
       FROM expenses WHERE company_id = ?`,
      [cid]
    ),
    query(
      `SELECT COALESCE(SUM(CASE WHEN direction='INCOMING' THEN amount ELSE 0 END),0) AS incoming,
              COALESCE(SUM(CASE WHEN direction='OUTGOING' THEN amount ELSE 0 END),0) AS outgoing
       FROM payments WHERE company_id = ?`,
      [cid]
    ),
    query(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN type IN ('CUSTOMER','BOTH') THEN 1 ELSE 0 END) AS customers,
              SUM(CASE WHEN type IN ('VENDOR','BOTH') THEN 1 ELSE 0 END) AS vendors
       FROM parties WHERE company_id = ?`,
      [cid]
    ),
    query(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN item_type='GOODS' AND stock_qty <= low_stock_alert THEN 1 ELSE 0 END) AS low_stock,
              COALESCE(SUM(CASE WHEN item_type='GOODS' THEN stock_qty * purchase_price ELSE 0 END),0) AS stock_value
       FROM items WHERE company_id = ?`,
      [cid]
    ),
    query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(grand_total),0) AS total
       FROM purchase_orders WHERE company_id = ? AND status IN ('OPEN','SENT','DRAFT')`,
      [cid]
    ),
  ]);

  const topCustomers = await query(
    `SELECT p.id, p.name, COALESCE(SUM(si.grand_total),0) AS total_billed, COALESCE(SUM(si.balance_due),0) AS due
     FROM sales_invoices si JOIN parties p ON p.id = si.party_id
     WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL})
     GROUP BY p.id, p.name ORDER BY total_billed DESC LIMIT 5`,
    [cid]
  );
  const topVendors = await query(
    `SELECT p.id, p.name, COALESCE(SUM(pb.grand_total),0) AS total_billed, COALESCE(SUM(pb.balance_due),0) AS due
     FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id
     WHERE pb.company_id = ? AND pb.status = 'APPROVED'
     GROUP BY p.id, p.name ORDER BY total_billed DESC LIMIT 5`,
    [cid]
  );

  return {
    company: {
      name: company.legal_name,
      gstin: company.gstin || 'Unregistered',
      state: `${company.state_code}-${company.state_name}`,
      financialYear: company.financial_year,
    },
    sales,
    receivables,
    purchases,
    payables,
    expenses,
    payments,
    parties: partyCount,
    items: itemStats,
    openPurchaseOrders: openPos,
    netGstPayable: Number(sales.gst) - (Number(purchases.itc) + Number(expenses.itc)),
    estimatedProfit: Number(sales.taxable) - Number(purchases.taxable) - Number(expenses.taxable),
    topCustomers,
    topVendors,
  };
}

/** Searches across tenant tables when the prompt names a specific party, item, or document number. */
async function searchMatchingEntity(cid, prompt) {
  const stop = new Set([
    'show', 'find', 'get', 'list', 'what', 'which', 'how', 'much', 'many', 'tell', 'about', 'all', 'the',
    'for', 'from', 'with', 'this', 'last', 'month', 'week', 'year', 'today', 'did', 'does', 'have', 'has',
    'company', 'details', 'detail', 'data', 'invoice', 'invoices', 'customer', 'customers', 'client', 'clients',
    'vendor', 'vendors', 'party', 'parties', 'item', 'items', 'product', 'products', 'service', 'services',
    'payment', 'payments', 'receipt', 'receipts', 'payout', 'expense', 'expenses', 'spend', 'spending',
    'bill', 'bills', 'order', 'orders', 'total', 'pending', 'overdue', 'balance', 'due', 'gst', 'itc',
    'liability', 'payable', 'payables', 'receivable', 'receivables', 'profit', 'loss', 'sales', 'sell', 'sold',
    'purchase', 'purchases', 'please', 'give', 'me', 'my', 'our', 'their', 'database', 'low', 'stock',
    'inventory', 'top', 'selling', 'highest', 'recent', 'recurring', 'quotation', 'quote', 'proforma',
    'challan', 'credit', 'debit', 'note', 'notes', 'upi', 'cash', 'bank', 'neft', 'transfer', 'summary',
    'report', 'unpaid', 'paid', 'overdue', 'po', 'pos', 'and', 'or', 'in', 'on', 'of', 'to', 'is', 'are',
  ]);
  const tokens = String(prompt || '')
    .replace(/[^\w/\-.]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !stop.has(t.toLowerCase()));

  if (!tokens.length) return null;

  for (const rawTerm of tokens) {
    const term = `%${rawTerm}%`;
    const [invByNum, matchedParties, matchedItems] = await Promise.all([
      query(
        `SELECT si.id, si.doc_type, si.invoice_number, si.invoice_date, si.grand_total, si.balance_due, si.payment_status, p.name AS party_name
         FROM sales_invoices si JOIN parties p ON p.id = si.party_id
         WHERE si.company_id = ? AND si.invoice_number LIKE ? ORDER BY si.id DESC LIMIT 6`,
        [cid, term]
      ),
      query(
        `SELECT p.id, p.type, p.name, p.gstin, p.state_name, p.phone, p.email,
           COALESCE((SELECT SUM(si.balance_due) FROM sales_invoices si WHERE si.party_id=p.id AND si.status='FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL})),0) AS receivable,
           COALESCE((SELECT SUM(pb.balance_due) FROM purchase_bills pb WHERE pb.vendor_id=p.id AND pb.status='APPROVED'),0) AS payable
         FROM parties p WHERE p.company_id = ? AND (p.name LIKE ? OR p.gstin LIKE ?) LIMIT 6`,
        [cid, term, term]
      ),
      query(
        `SELECT id, item_type, name, sku, hsn_sac, unit, sale_price, stock_qty, gst_rate
         FROM items WHERE company_id = ? AND (name LIKE ? OR sku LIKE ? OR hsn_sac LIKE ?) LIMIT 6`,
        [cid, term, term, term]
      ),
    ]);

    if (invByNum.length) {
      return {
        badge: ASSISTANT_BADGE,
        summary: `Found ${invByNum.length} document(s) matching "${rawTerm}":`,
        records: invByNum.map((r) => ({
          id: r.id,
          title: `${r.invoice_number} — ${r.party_name}`,
          subtitle: `${r.doc_type.replace(/_/g, ' ')} · ${ymd(r.invoice_date)} · ${r.payment_status} (Due: ${inr(r.balance_due)})`,
          amount: Number(r.grand_total),
          link: `/sales/${r.id}`,
        })),
      };
    }

    if (matchedParties.length) {
      const pIds = matchedParties.map((p) => p.id);
      const recentInv = await query(
        `SELECT si.id, si.invoice_number, si.invoice_date, si.grand_total, si.balance_due, si.payment_status, p.name AS party_name
         FROM sales_invoices si JOIN parties p ON p.id = si.party_id
         WHERE si.company_id = ? AND si.party_id IN (${pIds.map(() => '?').join(',')})
         ORDER BY si.invoice_date DESC, si.id DESC LIMIT 6`,
        [cid, ...pIds]
      );
      return {
        badge: ASSISTANT_BADGE,
        summary: `Found ${matchedParties.length} matching party record(s) for "${rawTerm}":`,
        records: [
          ...matchedParties.map((p) => ({
            id: `party-${p.id}`,
            title: `${p.name} (${p.type})`,
            subtitle: `${p.gstin || 'Unregistered'} · ${p.state_name} · Recv: ${inr(p.receivable)} · Pay: ${inr(p.payable)}`,
            amount: Number(p.receivable || p.payable || 0),
            link: '/parties',
          })),
          ...recentInv.map((r) => ({
            id: `inv-${r.id}`,
            title: `${r.invoice_number} — ${r.party_name}`,
            subtitle: `${ymd(r.invoice_date)} · ${r.payment_status} (Balance: ${inr(r.balance_due)})`,
            amount: Number(r.grand_total),
            link: `/sales/${r.id}`,
          })),
        ],
      };
    }

    if (matchedItems.length) {
      return {
        badge: ASSISTANT_BADGE,
        summary: `Found ${matchedItems.length} item(s) matching "${rawTerm}":`,
        records: matchedItems.map((it) => ({
          id: it.id,
          title: it.name,
          subtitle: `${it.item_type} · ${it.sku || 'No SKU'} · HSN/SAC ${it.hsn_sac || '—'} · GST ${it.gst_rate}% · Stock: ${it.stock_qty} ${it.unit}`,
          amount: Number(it.sale_price),
          link: it.item_type === 'SERVICE' ? '/services' : '/items',
        })),
      };
    }
  }
  return null;
}

async function synthesizeWithLlm(prompt, snapshot) {
  const provider = resolveAiProvider();
  if (!provider) return null;

  const sysPrompt = [
    'You are the TechX Invoice AI Accounting Assistant.',
    'Answer the user question accurately using ONLY the verified tenant database JSON snapshot provided below.',
    'Do not invent numbers or entities not present in the JSON. Format Indian Rupee values with ₹.',
    'Return ONLY JSON: { "summary": "concise 2-4 sentence answer grounded in exact figures" }.',
  ].join(' ');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    let text = '';
    let modelId = null;
    let totalTokens = 0;
    if (provider === 'openai') {
      modelId = env.openaiModel || 'gpt-4o';
      const res = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        signal: controller.signal,
        headers: { Authorization: `Bearer ${env.openaiApiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelId,
          temperature: 0.2,
          input: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: `Tenant Ledger JSON:\n${JSON.stringify(snapshot)}\n\nQuestion: ${prompt}` },
          ],
          text: { format: { type: 'json_object' } },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        text = data?.output_text || data?.output?.flatMap((o) => o?.content || []).find((c) => c?.type === 'output_text')?.text || '';
        totalTokens = Number(data?.usage?.total_tokens || 0);
      }
    } else if (provider === 'gemini') {
      modelId = env.geminiModel || 'gemini-2.5-flash';
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: `${sysPrompt}\n\nTenant Ledger JSON:\n${JSON.stringify(snapshot)}\n\nQuestion: ${prompt}` }] }],
          generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        totalTokens = Number(data?.usageMetadata?.totalTokenCount || 0);
      }
    }
    if (!text) return null;
    const parsed = JSON.parse(text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim());
    return parsed?.summary ? { summary: String(parsed.summary), provider, modelId, totalTokens } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Answers any natural-language question strictly from the active company's database. */
export async function answerAssistantQuery({ company, prompt, noFallback = false }) {
  const q = String(prompt || '').toLowerCase();
  const cid = company.id;

  // 0. If the user named a specific customer, vendor, item, SKU, GSTIN, or invoice #, match it directly first.
  const entityMatch = await searchMatchingEntity(cid, prompt);
  if (entityMatch) return entityMatch;

  // 1. Overdue / pending / unpaid receivables
  if (/\b(overdue|pending|receivable|unpaid|outstanding|collect|owed|owes)\b/.test(q)) {
    const rows = await query(
      `SELECT si.id, si.invoice_number, si.due_date, si.balance_due, si.payment_status, p.name AS party_name
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL}) AND si.balance_due > 0
       ORDER BY si.due_date ASC LIMIT 12`,
      [cid]
    );
    const total = rows.reduce((a, r) => a + Number(r.balance_due || 0), 0);
    return {
      badge: ASSISTANT_BADGE,
      summary: rows.length
        ? `You have ${rows.length} customer invoice(s) with pending/overdue balances totaling ${inr(total)}:`
        : 'Great news — you have zero pending or overdue customer invoices right now.',
      records: rows.map((r) => ({
        id: r.id,
        title: r.party_name,
        subtitle: `${r.invoice_number} · Due ${ymd(r.due_date)} · ${r.payment_status}`,
        amount: Number(r.balance_due),
        link: `/sales/${r.id}`,
      })),
    };
  }

  // 2. Expenses / ITC on expenses
  if (/\b(expense|expenses|spend|spending|overhead|rent|travel)\b/.test(q)) {
    const df = resolveDateFilter(q, 'expense_date');
    const rows = await query(
      `SELECT id, category, vendor_name, expense_date, total_amount, cgst_amount + sgst_amount + igst_amount AS gst, itc_eligible
       FROM expenses WHERE company_id = ?${df.sql} ORDER BY expense_date DESC, id DESC LIMIT 12`,
      [cid, ...df.params]
    );
    const total = rows.reduce((a, r) => a + Number(r.total_amount || 0), 0);
    const itc = rows.filter((r) => r.itc_eligible).reduce((a, r) => a + Number(r.gst || 0), 0);
    return {
      badge: ASSISTANT_BADGE,
      summary: rows.length
        ? `Found ${rows.length} expense(s) (${df.label}) totaling ${inr(total)} with ${inr(itc)} in eligible ITC:`
        : `No recorded expenses found for ${df.label}.`,
      records: rows.map((r) => ({
        id: r.id,
        title: `${r.vendor_name} — ${r.category}`,
        subtitle: `${ymd(r.expense_date)} · GST ${inr(r.gst)} · ${r.itc_eligible ? 'ITC Eligible' : 'Non-ITC'}`,
        amount: Number(r.total_amount),
        link: '/expenses',
      })),
    };
  }

  // 3. Low stock / inventory / products / services
  if (/\b(low stock|stock|inventory|product|products|item|items|top[- ]selling|service|services)\b/.test(q)) {
    if (/\blow stock\b|\binventory\b|\bstock\b/.test(q)) {
      const rows = await query(
        `SELECT id, item_type, name, sku, hsn_sac, unit, stock_qty, low_stock_alert, sale_price, purchase_price
         FROM items WHERE company_id = ? AND item_type = 'GOODS'
         ORDER BY (stock_qty <= low_stock_alert) DESC, stock_qty ASC LIMIT 12`,
        [cid]
      );
      const lowCount = rows.filter((r) => Number(r.stock_qty) <= Number(r.low_stock_alert)).length;
      const stockVal = rows.reduce((a, r) => a + Number(r.stock_qty) * Number(r.purchase_price), 0);
      return {
        badge: ASSISTANT_BADGE,
        summary: `Inventory tracks ${rows.length} product(s) worth ${inr(stockVal)} at cost (${lowCount} at/below low-stock alert):`,
        records: rows.map((r) => ({
          id: r.id,
          title: r.name,
          subtitle: `${r.sku || 'No SKU'} · Stock: ${r.stock_qty} ${r.unit} (Alert ≤ ${r.low_stock_alert})`,
          amount: Number(r.sale_price),
          amountLabel: `${r.stock_qty} ${r.unit}`,
          link: '/items',
        })),
      };
    }

    const rows = await query(
      `SELECT sii.item_name, sii.hsn_sac, SUM(sii.qty) AS total_qty, SUM(sii.line_total) AS total_rev
       FROM sales_invoice_items sii
       JOIN sales_invoices si ON si.id = sii.invoice_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL})
       GROUP BY sii.item_name, sii.hsn_sac
       ORDER BY total_rev DESC LIMIT 8`,
      [cid]
    );
    if (rows.length) {
      return {
        badge: ASSISTANT_BADGE,
        summary: `Top-selling products and services across finalized sales:`,
        records: rows.map((r, i) => ({
          id: i + 1,
          title: r.item_name,
          subtitle: `HSN/SAC ${r.hsn_sac || '—'} · Qty sold: ${r.total_qty}`,
          amount: Number(r.total_rev),
          link: '/items',
        })),
      };
    }
    const catalog = await query(`SELECT id, item_type, name, hsn_sac, unit, sale_price, gst_rate FROM items WHERE company_id = ? ORDER BY id DESC LIMIT 10`, [cid]);
    return {
      badge: ASSISTANT_BADGE,
      summary: `Your catalog has ${catalog.length} product(s)/service(s):`,
      records: catalog.map((it) => ({
        id: it.id,
        title: it.name,
        subtitle: `${it.item_type} · HSN/SAC ${it.hsn_sac || '—'} · GST ${it.gst_rate}%`,
        amount: Number(it.sale_price),
        link: it.item_type === 'SERVICE' ? '/services' : '/items',
      })),
    };
  }

  // 4. Purchase Orders
  if (/\b(purchase order|purchase orders|\bpo\b|\bpos\b)\b/.test(q)) {
    const rows = await query(
      `SELECT po.id, po.po_number, po.po_date, po.grand_total, po.status, p.name AS vendor_name
       FROM purchase_orders po JOIN parties p ON p.id = po.vendor_id
       WHERE po.company_id = ? ORDER BY po.po_date DESC, po.id DESC LIMIT 10`,
      [cid]
    );
    const total = rows.reduce((a, r) => a + Number(r.grand_total || 0), 0);
    return {
      badge: ASSISTANT_BADGE,
      summary: rows.length ? `Found ${rows.length} purchase order(s) totaling ${inr(total)}:` : 'No purchase orders found yet.',
      records: rows.map((r) => ({
        id: r.id,
        title: `${r.po_number} — ${r.vendor_name}`,
        subtitle: `${ymd(r.po_date)} · Status: ${r.status}`,
        amount: Number(r.grand_total),
        link: `/purchases/orders/${r.id}`,
      })),
    };
  }

  // 5. Purchases / Vendor Bills / Payables
  if (/\b(purchase|purchases|vendor|vendors|payable|payables|bill|bills)\b/.test(q)) {
    const df = resolveDateFilter(q, 'pb.bill_date');
    const rows = await query(
      `SELECT pb.id, pb.bill_number, pb.vendor_invoice_no, pb.bill_date, pb.grand_total, pb.balance_due, pb.payment_status, p.name AS vendor_name
       FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id
       WHERE pb.company_id = ? AND pb.status = 'APPROVED'${df.sql}
       ORDER BY pb.grand_total DESC LIMIT 10`,
      [cid, ...df.params]
    );
    const total = rows.reduce((a, r) => a + Number(r.grand_total || 0), 0);
    return {
      badge: ASSISTANT_BADGE,
      summary: rows.length
        ? `Approved purchase bills (${df.label}) total ${inr(total)} across ${rows.length} bill(s):`
        : `No approved purchase bills found for ${df.label}.`,
      records: rows.map((r) => ({
        id: r.id,
        title: r.vendor_name,
        subtitle: `${r.bill_number} (${r.vendor_invoice_no}) · ${ymd(r.bill_date)} · ${r.payment_status}`,
        amount: Number(r.grand_total),
        link: '/purchases/bills',
      })),
    };
  }

  // 6. Payments / Receipts / Payouts
  if (/\b(payment|payments|receipt|receipts|payout|upi|neft|cash|bank transfer)\b/.test(q)) {
    const df = resolveDateFilter(q, 'pay.payment_date');
    const rows = await query(
      `SELECT pay.id, pay.direction, pay.payment_date, pay.amount, pay.payment_mode, pay.reference_no, p.name AS party_name
       FROM payments pay JOIN parties p ON p.id = pay.party_id
       WHERE pay.company_id = ?${df.sql} ORDER BY pay.payment_date DESC, pay.id DESC LIMIT 12`,
      [cid, ...df.params]
    );
    const incoming = rows.filter((r) => r.direction === 'INCOMING').reduce((a, r) => a + Number(r.amount), 0);
    const outgoing = rows.filter((r) => r.direction === 'OUTGOING').reduce((a, r) => a + Number(r.amount), 0);
    return {
      badge: ASSISTANT_BADGE,
      summary: rows.length
        ? `Showing ${rows.length} payment(s) (${df.label}) — Incoming: ${inr(incoming)}, Outgoing: ${inr(outgoing)}:`
        : `No payments recorded for ${df.label}.`,
      records: rows.map((r) => ({
        id: r.id,
        title: `${r.direction === 'INCOMING' ? 'Receipt from' : 'Payout to'} ${r.party_name}`,
        subtitle: `${ymd(r.payment_date)} · ${r.payment_mode}${r.reference_no ? ` · Ref ${r.reference_no}` : ''}`,
        amount: Number(r.amount),
        link: '/payments',
      })),
    };
  }

  // 7. Parties / Customers list
  if (/\b(customer|customers|client|clients|party|parties)\b/.test(q)) {
    const rows = await query(
      `SELECT p.id, p.type, p.name, p.gstin, p.state_name,
         COALESCE((SELECT SUM(si.grand_total) FROM sales_invoices si WHERE si.party_id=p.id AND si.status='FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL})),0) AS total_sales,
         COALESCE((SELECT SUM(si.balance_due) FROM sales_invoices si WHERE si.party_id=p.id AND si.status='FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL})),0) AS due
       FROM parties p WHERE p.company_id = ? ORDER BY total_sales DESC, p.name ASC LIMIT 12`,
      [cid]
    );
    return {
      badge: ASSISTANT_BADGE,
      summary: `Found ${rows.length} party record(s) in your database:`,
      records: rows.map((r) => ({
        id: r.id,
        title: `${r.name} (${r.type})`,
        subtitle: `${r.gstin || 'Unregistered'} · ${r.state_name} · Due: ${inr(r.due)}`,
        amount: Number(r.total_sales),
        link: '/parties',
      })),
    };
  }

  // 8. Quotations / Proforma / Challan / Notes / Recent invoices / Monthly sales
  if (/\b(sell|sold|sale|sales|revenue|invoice|invoices|quotation|quote|proforma|challan|credit note|debit note|recurring)\b/.test(q)) {
    if (/\brecurring\b/.test(q)) {
      const rows = await query(
        `SELECT rs.id, rs.title, rs.frequency, rs.next_run_date, rs.amount_estimate, p.name AS party_name
         FROM recurring_schedules rs JOIN parties p ON p.id = rs.party_id
         WHERE rs.company_id = ? AND rs.is_active = 1 ORDER BY rs.next_run_date ASC LIMIT 10`,
        [cid]
      );
      return {
        badge: ASSISTANT_BADGE,
        summary: rows.length ? `You have ${rows.length} active recurring invoice schedule(s):` : 'No active recurring invoice schedules found.',
        records: rows.map((r) => ({
          id: r.id,
          title: `${r.title} — ${r.party_name}`,
          subtitle: `${r.frequency} · Next run: ${ymd(r.next_run_date)}`,
          amount: Number(r.amount_estimate),
          link: '/recurring',
        })),
      };
    }

    const df = resolveDateFilter(q, 'si.invoice_date');
    const docFilter = /\bquotation|quote\b/.test(q)
      ? "AND si.doc_type = 'QUOTATION'"
      : /\bproforma\b/.test(q)
        ? "AND si.doc_type = 'PROFORMA'"
        : /\bchallan\b/.test(q)
          ? "AND si.doc_type = 'DELIVERY_CHALLAN'"
          : /\bcredit note\b/.test(q)
            ? "AND si.doc_type = 'CREDIT_NOTE'"
            : /\bdebit note\b/.test(q)
              ? "AND si.doc_type = 'DEBIT_NOTE'"
              : `AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL})`;

    const rows = await query(
      `SELECT si.id, si.doc_type, si.invoice_number, si.invoice_date, si.grand_total, si.taxable_total,
              si.cgst_total + si.sgst_total + si.igst_total AS gst, si.payment_status, p.name AS party_name
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? ${docFilter}${df.sql}
       ORDER BY si.invoice_date DESC, si.id DESC LIMIT 12`,
      [cid, ...df.params]
    );
    const total = rows.reduce((a, r) => a + Number(r.grand_total || 0), 0);
    const gst = rows.reduce((a, r) => a + Number(r.gst || 0), 0);
    return {
      badge: ASSISTANT_BADGE,
      summary: rows.length
        ? `Across ${rows.length} document(s) (${df.label}), total value is ${inr(total)} (GST: ${inr(gst)}):`
        : `No matching sales documents found for ${df.label}.`,
      records: rows.map((r) => ({
        id: r.id,
        title: `${r.invoice_number} — ${r.party_name}`,
        subtitle: `${r.doc_type.replace(/_/g, ' ')} · ${ymd(r.invoice_date)} · ${r.payment_status}`,
        amount: Number(r.grand_total),
        link: `/sales/${r.id}`,
      })),
    };
  }

  // 9. Full tenant database snapshot + optional LLM synthesis (or deterministic summary)
  if (noFallback) return null;
  const snapshot = await fetchTenantSnapshot(company);
  const aiOut = await synthesizeWithLlm(prompt, snapshot);

  const deterministicSummary =
    `${company.legal_name} (${snapshot.company.gstin}) · ${snapshot.sales.count} finalized invoices totaling ${inr(snapshot.sales.total)} ` +
    `(Taxable: ${inr(snapshot.sales.taxable)}, Output GST: ${inr(snapshot.sales.gst)}). ` +
    `Purchases: ${inr(snapshot.purchases.total)} (ITC: ${inr(snapshot.purchases.itc)}), Expenses: ${inr(snapshot.expenses.total)} (ITC: ${inr(snapshot.expenses.itc)}). ` +
    `Net GST Payable: ${inr(snapshot.netGstPayable)} · Receivables Due: ${inr(snapshot.receivables.balance)} · Payables Due: ${inr(snapshot.payables.balance)}.`;

  return {
    badge: ASSISTANT_BADGE,
    summary: aiOut?.summary || deterministicSummary,
    records: snapshot.topCustomers.slice(0, 4).map((c) => ({
      id: `top-c-${c.id}`,
      title: `Top Customer: ${c.name}`,
      subtitle: `Receivable balance: ${inr(c.due)}`,
      amount: Number(c.total_billed),
      link: '/parties',
    })),
    _meta: aiOut ? { provider: aiOut.provider, modelId: aiOut.modelId, totalTokens: aiOut.totalTokens } : null,
  };
}
